import { count, desc, ilike, lt, or, sql } from "drizzle-orm";
import type { ActivityList, ActivityListQuery } from "@hub/shared/api/agents";
import { config } from "../config";
import { getDb, type DbOrTx } from "../db/client";
import { agentActivity } from "../db/schema";
import { isFailedQuery, logger } from "../logger";
import type { AgentPrincipal, ServicePrincipal } from "./principal";

/*
 * The activity log: what AI apps (MCP) and bots (knowledge API) asked, for
 * admins' oversight (Administration → AI activity). It keeps who, through
 * which app, which tool, the search words, the number of results and the
 * time taken (or that it failed), never what the results said, for
 * ACTIVITY_LOG_DAYS days (0: nothing is recorded).
 */

export type ActivityInput = {
  /** The MCP tool (search, fetch, find_people and the tools of modules) or the knowledge API's search. */
  action: string;
  query: string | null;
  /** How many results; null when the request failed. */
  results: number | null;
  ms: number;
};

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/** The longest an answer to an AI app or bot waits for its log entry. */
export const RECORD_WAIT_MS = 1000;
/** The longest one log write may wait for a lock or run; then the database cancels it. */
const WRITE_TIMEOUT_MS = 2000;

let pending = 0;
/** Log writes not finished yet (for tests). */
export const pendingActivityWrites = () => pending;
/** The log never holds more than half of the database connections. */
const maxPending = () => Math.max(1, Math.floor(config().DATABASE_POOL_SIZE / 2));

/**
 * Writes one entry in its own transaction on the pool, never in a caller's
 * transaction (the timeouts would outlive the write); the database cancels
 * it after WRITE_TIMEOUT_MS so it never holds a connection long.
 */
async function insertEntry(values: typeof agentActivity.$inferInsert) {
  await getDb().transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('lock_timeout', ${String(WRITE_TIMEOUT_MS)}, true), set_config('statement_timeout', ${String(WRITE_TIMEOUT_MS)}, true)`,
    );
    await tx.insert(agentActivity).values(values);
  });
}

/**
 * Records a request of an AI app or bot. A failure is logged (without the
 * query) and never fails the request. The request waits at most `waitMs`
 * for the entry; the write itself is cancelled after WRITE_TIMEOUT_MS, and
 * while half of the connections are busy with log writes, new entries
 * are dropped (with a warning) instead of queuing.
 */
export async function recordActivity(
  who: AgentPrincipal | ServicePrincipal,
  entry: ActivityInput,
  waitMs = RECORD_WAIT_MS,
) {
  if (config().ACTIVITY_LOG_DAYS === 0) return;
  if (pending >= maxPending()) {
    logger.warn({ pending }, "AI activity not recorded: earlier entries are still being written");
    return;
  }
  const app = who.kind === "agent";
  pending += 1;
  const write = insertEntry({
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
        // Database errors can quote the values, so only the code (Drizzle wraps it in `cause`).
        const cause: unknown = isFailedQuery(error) ? error.cause : error;
        const code =
          cause instanceof Error && "code" in cause && typeof cause.code === "string"
            ? cause.code
            : undefined;
        logger.warn({ code }, "could not record AI activity");
        return true;
      },
    )
    .finally(() => {
      pending -= 1;
    });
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
    await recordActivity(who, { ...entry, results: null, ms: performance.now() - started });
    throw error;
  }
  await recordActivity(who, { ...entry, results: count(value), ms: performance.now() - started });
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
