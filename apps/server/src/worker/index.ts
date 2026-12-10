import { writeFile } from "node:fs/promises";
import { config } from "../config";
import { isDatabaseUnavailable, retryWhileUnavailable } from "../db/outage";
import { logger } from "../logger";
import { monitored } from "../error-reporting";
import { directory } from "../directory";
import { BRIEF_JOB_MINUTES, runBriefs } from "../brief/schedule";
import { getDb } from "../db/client";
import { refreshReadiness } from "../modules/logbook/process";

/** How often the worker touches WORKER_HEARTBEAT_FILE. */
const HEARTBEAT_MS = 5_000;

export type Stop = () => Promise<void>;

type Schedule = { task: string; monitor: string; minutes: number; firstDelayMs: number };

/**
 * Repeats a job every `minutes`, first after `firstDelayMs`, with Sentry
 * check-ins. While the database is unreachable, a run tries again (see
 * `retryWhileUnavailable`). Errors are logged, never thrown.
 */
function every({ task, monitor, minutes, firstDelayMs }: Schedule, job: () => Promise<unknown>): Stop {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<unknown> | undefined;
  const stopping = new AbortController();
  const run = () => {
    running = monitored(monitor, { minutes }, () =>
      retryWhileUnavailable(task, job, { signal: stopping.signal }),
    )
      .catch((error: unknown) => {
        // The outage itself is reported once, by `databaseOutage`.
        if (isDatabaseUnavailable(error)) logger.warn({ err: error, task }, "scheduled job gave up");
        else logger.error({ err: error, task }, "scheduled job failed");
      })
      .finally(() => {
        running = undefined;
        if (!stopping.signal.aborted) timer = setTimeout(run, minutes * 60_000);
      });
  };
  timer = setTimeout(run, firstDelayMs);
  return async () => {
    stopping.abort();
    clearTimeout(timer);
    await running;
  };
}

/**
 * The worker: runs the scheduled jobs (the directory sync with
 * DIRECTORY=keycloak, the morning briefs, the Logbook's readiness to decide
 * as deadlines pass). It survives a database restart: a job logs warnings
 * and tries again with backoff (`db/outage.ts`).
 */
export function startWorker(): Stop {
  const heartbeatFile = config().WORKER_HEARTBEAT_FILE;
  const beat = () => {
    if (heartbeatFile) void writeFile(heartbeatFile, "").catch(() => undefined);
  };
  beat();
  const heartbeat = setInterval(beat, HEARTBEAT_MS);

  const stops: Stop[] = [];
  const { mode, sync } = directory();
  if (sync) {
    stops.push(
      every(
        {
          task: "directory-sync",
          monitor: "hub-directory-sync",
          minutes: sync.everyMinutes,
          firstDelayMs: 2_000,
        },
        () => sync.run(),
      ),
    );
  }
  stops.push(
    every(
      {
        task: "morning-briefs",
        monitor: "hub-morning-briefs",
        minutes: BRIEF_JOB_MINUTES,
        firstDelayMs: 30_000,
      },
      () => runBriefs(),
    ),
  );
  // Proposals become ready to decide when their objection deadline passes.
  stops.push(
    every(
      { task: "logbook-readiness", monitor: "hub-logbook-readiness", minutes: 5, firstDelayMs: 5_000 },
      () => refreshReadiness(getDb()),
    ),
  );
  logger.info({ directory: mode }, "worker started");

  return async () => {
    clearInterval(heartbeat);
    await Promise.all(stops.map((stop) => stop()));
  };
}
