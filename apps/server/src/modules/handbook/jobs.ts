import { sql } from "drizzle-orm";
import { LOCK_EXPIRE_SECONDS, LOCK_IDLE_SECONDS } from "@hub/shared/handbook/limits";
import { getDb } from "../../db/client";
import { pruneUnusedUploads } from "./files";
import { editLocks } from "./schema";

/** Removes ended edit locks and uploads no saved text ever used. */
export async function pruneHandbook() {
  const db = getDb();
  await db
    .delete(editLocks)
    .where(
      sql`${editLocks.renewedAt} < now() - make_interval(secs => ${LOCK_EXPIRE_SECONDS}) or ${editLocks.activityAt} < now() - make_interval(secs => ${LOCK_IDLE_SECONDS})`,
    );
  return pruneUnusedUploads(db);
}
