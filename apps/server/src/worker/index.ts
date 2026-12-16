import { writeFile } from "node:fs/promises";
import { config } from "../config";
import { isDatabaseUnavailable, pause, retryWhileUnavailable } from "../db/outage";
import { logger } from "../logger";
import { monitored } from "../error-reporting";
import { directory } from "../directory";
import { refreshPilot } from "../directory/pilot";
import { refreshNativeStaff } from "../directory/native";
import { getDb } from "../db/client";
import { moduleActive, type Job, type ServerModule } from "../core/modules";
import { MODULES } from "../modules";
import { indexKnowledge } from "../knowledge/indexer";
import type { KnowledgeSource } from "../knowledge/source";
import { pruneAgents } from "../agents/prune";

/** How often the worker touches WORKER_HEARTBEAT_FILE. */
const HEARTBEAT_MS = 5_000;

export type Stop = () => Promise<void>;

/** The jobs of the modules. A module that is off skips its runs; turned on again, the next run works. */
export function moduleJobs(modules: ServerModule[]): Job[] {
  return modules.flatMap((module) =>
    (module.jobs ?? []).map((job) => {
      if (module.core) return job;
      const id = module.id;
      return {
        ...job,
        run: async (signal: AbortSignal) =>
          (await moduleActive(getDb(), id)) ? job.run(signal) : "module off",
      };
    }),
  );
}

/** The sources of the shared index, by module ID. A module that is off still keeps its documents current. */
export function knowledgeSources(modules: ServerModule[]): Map<string, KnowledgeSource> {
  return new Map(
    modules.flatMap((module) => (module.knowledge ? [[module.id, module.knowledge] as const] : [])),
  );
}

type Schedule = Omit<Job, "run">;

/** How long a failed directory sync waits before its second attempt. */
const SYNC_RETRY_MS = 60_000;

/**
 * Runs the directory sync, and once more after a minute when it fails: the
 * next scheduled one may come too late for `roleMaxAgeSeconds`. A lost
 * database is left to `retryWhileUnavailable`.
 */
export async function syncWithRetry(sync: () => Promise<unknown>, signal: AbortSignal) {
  try {
    return await sync();
  } catch (error) {
    if (isDatabaseUnavailable(error)) throw error;
    logger.warn({ err: error }, "directory sync failed; trying again in a minute");
    await pause(SYNC_RETRY_MS, signal);
    if (signal.aborted) throw error;
    return sync();
  }
}

/**
 * Repeats a job every `minutes`, first after `firstDelayMs`, with Sentry
 * check-ins. While the database is unreachable, a run tries again (see
 * `retryWhileUnavailable`). Errors are logged, never thrown.
 */
function every(
  { task, monitor, minutes, firstDelayMs }: Schedule,
  job: (signal: AbortSignal) => Promise<unknown>,
): Stop {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<unknown> | undefined;
  const stopping = new AbortController();
  const run = () => {
    running = monitored(monitor, { minutes }, () =>
      retryWhileUnavailable(task, () => job(stopping.signal), { signal: stopping.signal }),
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
 * DIRECTORY=keycloak, the shared index for search, the cleanup of connected
 * AI apps' expired tokens, and the jobs of the
 * modules: the morning briefs, the Logbook's readiness to decide as
 * deadlines pass). It survives a database restart: a job logs warnings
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
  if (config().IAM_PILOT_TOKEN || config().IAM_BUNDLED) {
    stops.push(
      every({ task: "iam-roster", monitor: "hub-iam-roster", minutes: 5 / 60, firstDelayMs: 0 }, () =>
        refreshPilot(getDb()),
      ),
    );
  }
  if (config().iamSessions) {
    stops.push(
      every({ task: "iam-status", monitor: "hub-iam-status", minutes: 2, firstDelayMs: 2_000 }, (signal) =>
        refreshNativeStaff(getDb(), signal),
      ),
    );
  }
  if (sync) {
    stops.push(
      every(
        {
          task: "directory-sync",
          monitor: "hub-directory-sync",
          minutes: sync.everyMinutes,
          firstDelayMs: 2_000,
        },
        (signal) => syncWithRetry(() => sync.run(), signal),
      ),
    );
  }
  for (const { run, ...schedule } of moduleJobs(MODULES)) stops.push(every(schedule, run));
  // The shared index for search: changed documents, then their vectors.
  const sources = knowledgeSources(MODULES);
  stops.push(
    every(
      { task: "knowledge-index", monitor: "hub-knowledge-index", minutes: 1, firstDelayMs: 10_000 },
      (signal) => indexKnowledge(getDb(), sources, signal),
    ),
  );
  // Expired sign-ins and tokens of connected AI apps.
  stops.push(
    every({ task: "agents-prune", monitor: "hub-agents-prune", minutes: 60, firstDelayMs: 60_000 }, () =>
      pruneAgents(getDb()),
    ),
  );
  logger.info({ directory: mode }, "worker started");

  return async () => {
    clearInterval(heartbeat);
    await Promise.all(stops.map((stop) => stop()));
  };
}
