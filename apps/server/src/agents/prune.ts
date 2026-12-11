import { lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { oauthRequests } from "../db/schema";
import { pruneActivity } from "./activity";
import { pruneExpiredCredentials } from "./credentials";
import { pruneUnusedClients } from "./oauth/clients";

/**
 * Removes expired sign-in requests and tokens of connected apps, apps nobody
 * connected, and activity older than ACTIVITY_LOG_DAYS.
 */
export async function pruneAgents(db: Db) {
  await db.delete(oauthRequests).where(lt(oauthRequests.expiresAt, sql`now() - interval '1 day'`));
  await pruneUnusedClients(db);
  await pruneExpiredCredentials(db);
  await pruneActivity(db);
}
