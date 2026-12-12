import { and, eq, gt } from "drizzle-orm";
import { roleSchema } from "@hub/shared/roles";
import { directory } from "../../directory";
import { getDb } from "../../db/client";
import { sessions, users } from "../../db/schema";

// A Hub session can retain its last known role during a directory outage.
// The optional menu needs recent evidence even in that case.
export async function admitted(sessionId: string) {
  const source = directory();
  const age = source.roleMaxAgeSeconds ?? source.sync!.everyMinutes * 2 * 60;
  const cutoff = new Date(Date.now() - age * 1000);
  const [row] = await getDb()
    .select({ role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.id, sessionId),
        gt(sessions.expiresAt, new Date()),
        gt(users.roleCheckedAt, cutoff),
        source.roleMaxAgeSeconds === null ? undefined : gt(sessions.createdAt, cutoff),
      ),
    );
  return roleSchema.safeParse(row?.role).success;
}
