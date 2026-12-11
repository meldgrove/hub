import { lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { oauthRequests } from "../db/schema";
import { pruneExpiredCredentials } from "./credentials";
import { pruneUnusedClients } from "./oauth/clients";

/** Removes expired sign-in requests and tokens of connected apps, and apps nobody connected. */
export async function pruneAgents(db: Db) {
  await db.delete(oauthRequests).where(lt(oauthRequests.expiresAt, sql`now() - interval '1 day'`));
  await pruneUnusedClients(db);
  await pruneExpiredCredentials(db);
}
