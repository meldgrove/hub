import { and, desc, eq, lt, sql } from "drizzle-orm";
import {
  briefPreferencesSchema,
  DEFAULT_BRIEF_PREFERENCES,
  type BriefPoint,
  type BriefPreferences,
  type BriefPreferencesUpdate,
  unreadSourceSchema,
  type BriefState,
} from "@hub/shared/api/brief";
import { moduleActive } from "../../core/modules";
import type { Locale } from "@hub/shared/locale";
import { clockIn, dateIn, instantAt, zoneOrUtc } from "../../core/time";
import type { DbOrTx } from "../../db/client";
import { briefPreferences, briefs } from "./schema";
import { hasActiveConnection } from "../connections";

/**
 * A brief that has been "writing" this long was interrupted (restart): it
 * counts as failed. Writing takes at most about six minutes (two rounds of
 * two tries of 90 seconds, and reading the sources).
 */
export const WRITING_TIMEOUT_MS = 10 * 60_000;
/** Briefs are kept this long. */
export const KEEP_DAYS = 30;

export type BriefPerson = { id: string; timeZone: string | null; locale: Locale };

export type BriefRow = typeof briefs.$inferSelect;

/** One attempt at writing a brief: only this attempt may store its result. */
export type BriefClaim = { id: string; attempt: number };

export async function preferencesOf(db: DbOrTx, userId: string): Promise<BriefPreferences> {
  const [row] = await db.select().from(briefPreferences).where(eq(briefPreferences.userId, userId));
  if (!row) return DEFAULT_BRIEF_PREFERENCES;
  const parsed = briefPreferencesSchema.safeParse(row);
  // Never turn a source back on because a stored preference was invalid.
  return parsed.success ? parsed.data : { ...DEFAULT_BRIEF_PREFERENCES, enabled: false };
}

export async function needsSetup(db: DbOrTx, userId: string, preferences: BriefPreferences) {
  return (
    preferences.sources === null &&
    (!(await moduleActive(db, "connections")) || !(await hasActiveConnection(db, userId)))
  );
}

export async function savePreferences(db: DbOrTx, userId: string, values: BriefPreferencesUpdate) {
  await db
    .insert(briefPreferences)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: briefPreferences.userId, set: { ...values, updatedAt: sql`now()` } });
}

/** When today's brief is due, or null when today is not one of the person's days. */
export function dueAt(preferences: BriefPreferences, now: Date, timeZone: string): Date | null {
  const { weekday } = clockIn(now, timeZone);
  if (!preferences.days.includes(weekday)) return null;
  return instantAt(dateIn(now, timeZone), preferences.time, timeZone);
}

export async function briefOn(db: DbOrTx, userId: string, date: string): Promise<BriefRow | undefined> {
  const [row] = await db
    .select()
    .from(briefs)
    .where(and(eq(briefs.userId, userId), eq(briefs.date, date)));
  return row;
}

/** When the person's last brief before `date` was written; null without one. */
export async function lastBriefBefore(db: DbOrTx, userId: string, date: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: briefs.updatedAt })
    .from(briefs)
    .where(and(eq(briefs.userId, userId), eq(briefs.status, "ready"), lt(briefs.date, date)))
    .orderBy(desc(briefs.date))
    .limit(1);
  return row?.at ?? null;
}

export const isStale = (row: BriefRow, now: Date) =>
  row.status === "writing" && now.getTime() - row.startedAt.getTime() > WRITING_TIMEOUT_MS;

/** Today's brief as the person sees it. `available`: the installation has an AI model. */
export async function briefStateOf(
  db: DbOrTx,
  person: BriefPerson,
  available: boolean,
  now = new Date(),
): Promise<BriefState> {
  if (!available) return { state: "unavailable", brief: null, scheduledAt: null };
  const preferences = await preferencesOf(db, person.id);
  if (!preferences.enabled) return { state: "off", brief: null, scheduledAt: null };
  const paused = preferences.sources?.length === 0;
  const timeZone = zoneOrUtc(person.timeZone);
  const date = dateIn(now, timeZone);
  const row = await briefOn(db, person.id, date);
  if (row?.status === "ready") {
    return {
      state: paused ? "no_sources" : "ready",
      scheduledAt: null,
      brief: {
        date,
        createdAt: row.updatedAt.toISOString(),
        summary: row.summary,
        points: row.points,
        unread: row.unread.flatMap((source) => {
          const parsed = unreadSourceSchema.safeParse(source);
          return parsed.success ? [parsed.data] : [];
        }),
      },
    };
  }
  if (paused) return { state: "no_sources", brief: null, scheduledAt: null };
  if (row?.status === "writing" && !isStale(row, now))
    return { state: "writing", brief: null, scheduledAt: null };
  if (row) return { state: "failed", brief: null, scheduledAt: null };
  const due = dueAt(preferences, now, timeZone);
  const coming = due && !(await needsSetup(db, person.id, preferences));
  return { state: "scheduled", brief: null, scheduledAt: coming ? due.toISOString() : null };
}

/**
 * Starts writing the person's brief for `date`, unless it is being written or
 * done. `rewrite` also replaces a finished one. Returns the attempt, or null.
 * The unique (person, date) index makes this safe between the worker and a
 * person pressing the button.
 */
export async function claimBrief(
  db: DbOrTx,
  userId: string,
  date: string,
  options: { rewrite?: boolean } = {},
): Promise<BriefClaim | null> {
  const staleBefore = sql`now() - make_interval(secs => ${WRITING_TIMEOUT_MS / 1000})`;
  const [row] = await db
    .insert(briefs)
    .values({ userId, date, status: "writing" })
    .onConflictDoUpdate({
      target: [briefs.userId, briefs.date],
      set: {
        status: "writing",
        error: null,
        attempts: sql`${briefs.attempts} + 1`,
        startedAt: sql`now()`,
        updatedAt: sql`now()`,
      },
      setWhere: options.rewrite
        ? sql`${briefs.status} <> 'writing' or ${briefs.startedAt} < ${staleBefore}`
        : sql`${briefs.status} = 'failed' or (${briefs.status} = 'writing' and ${briefs.startedAt} < ${staleBefore})`,
    })
    .returning({ id: briefs.id, attempt: briefs.attempts });
  return row ?? null;
}

/** The row, if this attempt still holds it (a later attempt may have taken over a stale one). */
const heldBy = (claim: BriefClaim) =>
  and(eq(briefs.id, claim.id), eq(briefs.attempts, claim.attempt), eq(briefs.status, "writing"));

export async function finishBrief(
  db: DbOrTx,
  claim: BriefClaim,
  result: {
    summary: string;
    points: BriefPoint[];
    unread: string[];
    model: string | null;
    inputTokens: number;
    outputTokens: number;
  },
) {
  await db
    .update(briefs)
    .set({ ...result, status: "ready", error: null, updatedAt: sql`now()` })
    .where(heldBy(claim));
}

export async function failBrief(db: DbOrTx, claim: BriefClaim, error: string) {
  await db
    .update(briefs)
    .set({ status: "failed", error, summary: "", points: [], updatedAt: sql`now()` })
    .where(heldBy(claim));
}

/** Deletes briefs older than `KEEP_DAYS`. */
export async function removeOldBriefs(db: DbOrTx, now = new Date()) {
  const before = new Date(now.getTime() - KEEP_DAYS * 24 * 3600_000);
  const removed = await db.delete(briefs).where(lt(briefs.createdAt, before)).returning({ id: briefs.id });
  return removed.length;
}
