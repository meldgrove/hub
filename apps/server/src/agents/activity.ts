import { count, desc, ilike, lt, or, sql } from "drizzle-orm";
import type { ActivityList, ActivityListQuery } from "@hub/shared/api/agents";
import { config } from "../config";
import type { DbOrTx } from "../db/client";
import { agentActivity } from "../db/schema";
import { logger } from "../logger";
import type { AgentPrincipal, ServicePrincipal } from "./principal";

/*
 * The activity log: what AI apps (MCP) and bots (knowledge API) asked, for
 * admins' oversight (Administration → AI activity). It keeps who, through
 * which app, which tool, the search words, the number of results and the
 * time taken (or that it failed), never what the results said, for
 * ACTIVITY_LOG_DAYS days (0: nothing is recorded).
 */

export type ActivityInput = {
  action: "search" | "fetch" | "find_people";
  query: string | null;
  /** How many results; null when the request failed. */
  results: number | null;
  ms: number;
};

/** The longest an answer to an AI app or bot waits for its log entry. */
export const RECORD_WAIT_MS = 1000;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/**
 * Records a request of an AI app or bot. A failure is logged (without the
 * query) and never fails the request, and the request waits at most
 * `waitMs` for the entry: a slow database lets the write finish later.
 */
export async function recordActivity(
  db: DbOrTx,
  who: AgentPrincipal | ServicePrincipal,
  entry: ActivityInput,
  waitMs = RECORD_WAIT_MS,
) {
  if (config().ACTIVITY_LOG_DAYS === 0) return;
  const app = who.kind === "agent";
  const write = db
    .insert(agentActivity)
    .values({
      userId: app ? who.user.id : null,
      credentialId: who.credentialId,
      actor: app ? who.user.name || who.user.email : who.name,
      channel: app ? "app" : "bot",
      client: app ? who.clientName : null,
      action: entry.action,
      query: entry.query?.slice(0, 500) ?? null,
      results: entry.results,
      ms: Math.max(0, Math.round(entry.ms)),
    })
    .then(
      () => true,
      (error: unknown) => {
        // Database errors can quote the values, so only the code.
        const code = error instanceof Error && "code" in error ? String(error.code) : undefined;
        logger.warn({ code }, "could not record AI activity");
        return true;
      },
    );
  let timer: NodeJS.Timeout | undefined;
  const waited = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), waitMs);
  });
  const done = await Promise.race([write, waited]);
  clearTimeout(timer);
  if (!done) logger.warn({ waitMs }, "AI activity is slow to record; answered without waiting");
}

/**
 * Runs an AI app's or bot's request and records it: with the number of
 * results `count` gives, or as failed (results null) when `run` throws.
 */
export async function withActivity<T>(
  db: DbOrTx,
  who: AgentPrincipal | ServicePrincipal,
  entry: Pick<ActivityInput, "action" | "query">,
  run: () => Promise<T>,
  count: (value: T) => number,
): Promise<T> {
  const started = performance.now();
  let value: T;
  try {
    value = await run();
  } catch (error) {
    await recordActivity(db, who, { ...entry, results: null, ms: performance.now() - started });
    throw error;
  }
  await recordActivity(db, who, { ...entry, results: count(value), ms: performance.now() - started });
  return value;
}

/** The log, newest first; `q` finds words in the person, bot, app or query. */
export async function listActivity(db: DbOrTx, query: ActivityListQuery): Promise<ActivityList> {
  const pattern = query.q ? `%${escapeLike(query.q)}%` : null;
  const where = pattern
    ? or(
        ilike(agentActivity.actor, pattern),
        ilike(agentActivity.client, pattern),
        ilike(agentActivity.query, pattern),
      )
    : undefined;
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(agentActivity)
      .where(where)
      .orderBy(desc(agentActivity.createdAt), desc(agentActivity.id))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ value: count() }).from(agentActivity).where(where),
  ]);
  return {
    items: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      actor: row.actor,
      channel: row.channel === "bot" ? "bot" : "app",
      client: row.client,
      action: row.action,
      query: row.query,
      results: row.results,
      ms: row.ms,
    })),
    total: total?.value ?? 0,
    days: config().ACTIVITY_LOG_DAYS,
  };
}

/** Removes entries older than `days` (all of them with 0); returns how many. */
export async function pruneActivity(db: DbOrTx, days = config().ACTIVITY_LOG_DAYS): Promise<number> {
  const result =
    days === 0
      ? await db.delete(agentActivity)
      : await db
          .delete(agentActivity)
          .where(lt(agentActivity.createdAt, sql`now() - make_interval(days => ${days})`));
  return result.rowCount ?? 0;
}
