import type pg from "pg";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { config } from "../config";
import { SERVER_ROOT } from "../paths";
import { getPool } from "./client";
import { logger } from "../logger";

export function migrationsFolder(): string {
  return config().MIGRATIONS_DIR ?? path.join(SERVER_ROOT, "drizzle");
}

/** Applies the SQL migrations under an advisory lock, so parallel deploys wait for each other. */
export async function runMigrations() {
  const client = await getPool().connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('hub.migrations'))");
    logger.info({ folder: migrationsFolder() }, "applying database migrations");
    // A one-connection pool has no second client while this lock is held.
    await migrate(drizzle(client), { migrationsFolder: migrationsFolder() });
    logger.info("database migrations applied");
  } finally {
    const result = await client
      .query<{ unlocked: boolean }>("select pg_advisory_unlock(hashtext('hub.migrations')) as unlocked")
      .catch(() => null);
    // Never return a possibly locked session to the pool.
    client.release(!result?.rows[0]?.unlocked);
  }
}

/** A partial restore can leave the migration ledger newer than the restored data.
 * Never serve an old action, search document or embedding in that state. */
export async function assertCurrentData(pool: pg.Pool = getPool()) {
  const result = await pool.query(`
   SELECT EXISTS (SELECT FROM unnest(array['projects','project_tasks','project_members',
     'project_comments','project_events','meeting_tasks']) AS old(name)
     WHERE to_regclass('public.' || old.name) IS NOT NULL)
   OR EXISTS (SELECT FROM knowledge_queue WHERE source = 'projects')
   OR EXISTS (SELECT FROM briefs WHERE points @? '$[*].url ? (@ starts with "/projects/")')
   OR EXISTS (SELECT FROM knowledge_documents WHERE source = 'projects'
     OR (source = 'meetings' AND metadata ? 'tasks'))
   OR EXISTS (SELECT FROM meeting_events WHERE action IN ('task.added','task.removed'))
   AS stale`);
  if (result.rows[0].stale)
    throw new Error(
      "Old project or meeting action data found. Restore a consistent database and run migrations before serving traffic.",
    );
}
