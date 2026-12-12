import { and, eq } from "drizzle-orm";
import { roleSchema } from "@hub/shared/roles";
import { currentStaffSession } from "../../directory/access";
import { getDb } from "../../db/client";
import { sessions, users } from "../../db/schema";

// A shortcut requires the same current access as a direct request to Hub.
export async function admitted(sessionId: string) {
  const [row] = await getDb()
    .select({ role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sessionId), currentStaffSession()));
  return roleSchema.safeParse(row?.role).success;
}
