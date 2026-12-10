import { and, eq, exists, inArray, isNotNull } from "drizzle-orm";
import { briefPreferencesSchema, DEFAULT_BRIEF_PREFERENCES } from "@hub/shared/api/brief";
import { localeSchema } from "@hub/shared/locale";
import { aiConnection } from "../ai";
import { dateIn, zoneOrUtc } from "../core/time";
import { getDb, type DbOrTx } from "../db/client";
import { briefPreferences, briefs, connections, users } from "../db/schema";
import { logger } from "../logger";
import { claimBrief, dueAt, removeOldBriefs, WRITING_TIMEOUT_MS, type BriefPerson } from "./store";
import { fillBrief } from "./write";

/** How often the worker looks for briefs to write. */
export const BRIEF_JOB_MINUTES = 5;
/** Attempts per brief and day; the person can always try again. */
const MAX_ATTEMPTS = 3;
/** Wait between automatic attempts. */
const RETRY_AFTER_MS = 15 * 60_000;
/** Briefs written at the same time, and per run. */
const PARALLEL = 3;
const PER_RUN = 60;

/**
 * The people whose brief is due now: they have access and a connected
 * account, it is one of their days and past their time, and today's brief is
 * missing (or failed, for another attempt).
 */
export async function dueBriefs(db: DbOrTx, now = new Date()): Promise<(BriefPerson & { date: string })[]> {
  const candidates = await db
    .select({
      id: users.id,
      timeZone: users.timeZone,
      locale: users.locale,
      enabled: briefPreferences.enabled,
      time: briefPreferences.time,
      days: briefPreferences.days,
    })
    .from(users)
    .leftJoin(briefPreferences, eq(briefPreferences.userId, users.id))
    .where(
      and(
        isNotNull(users.role),
        exists(
          db
            .select({ id: connections.id })
            .from(connections)
            .where(and(eq(connections.userId, users.id), eq(connections.status, "active"))),
        ),
      ),
    );
  const due = candidates.flatMap((candidate) => {
    const parsed = briefPreferencesSchema.safeParse(candidate);
    const preferences =
      candidate.enabled === null || !parsed.success ? DEFAULT_BRIEF_PREFERENCES : parsed.data;
    if (!preferences.enabled) return [];
    const timeZone = zoneOrUtc(candidate.timeZone);
    const at = dueAt(preferences, now, timeZone);
    if (!at || at > now) return [];
    const locale = localeSchema.safeParse(candidate.locale);
    return [
      {
        id: candidate.id,
        timeZone: candidate.timeZone,
        locale: locale.success ? locale.data : ("en" as const),
        date: dateIn(now, timeZone),
      },
    ];
  });
  if (due.length === 0) return [];
  const existing = await db
    .select()
    .from(briefs)
    .where(
      and(
        inArray(
          briefs.userId,
          due.map((person) => person.id),
        ),
        inArray(briefs.date, [...new Set(due.map((person) => person.date))]),
      ),
    );
  return due.filter((person) => {
    const row = existing.find((brief) => brief.userId === person.id && brief.date === person.date);
    if (!row) return true;
    if (row.attempts >= MAX_ATTEMPTS) return false;
    if (row.status === "failed") return now.getTime() - row.updatedAt.getTime() >= RETRY_AFTER_MS;
    // An interrupted brief waits like a failed one, counted from when it became stale.
    return (
      row.status === "writing" &&
      now.getTime() - row.startedAt.getTime() >= WRITING_TIMEOUT_MS + RETRY_AFTER_MS
    );
  });
}

/** The worker's job: writes the briefs that are due and deletes old ones. */
export async function runBriefs(now = new Date()) {
  const db = getDb();
  const removed = await removeOldBriefs(db, now);
  const connection = await aiConnection(db);
  if (!connection) return { written: 0, failed: 0, removed };
  const queue = (await dueBriefs(db, now)).slice(0, PER_RUN);
  let written = 0;
  let failed = 0;
  const next = async (): Promise<void> => {
    const person = queue.shift();
    if (!person) return;
    const claim = await claimBrief(db, person.id, person.date);
    if (claim) {
      const result = await fillBrief(claim, person, connection, now);
      if (result === "written") written += 1;
      else failed += 1;
    }
    return next();
  };
  await Promise.all(Array.from({ length: PARALLEL }, next));
  if (written || failed || removed) logger.info({ written, failed, removed }, "morning briefs");
  return { written, failed, removed };
}
