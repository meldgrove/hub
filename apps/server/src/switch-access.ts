import { and, eq } from "drizzle-orm";
import { config } from "./config";
import { getDb } from "./db/client";
import { users } from "./db/schema";
import { assignedStaff, currentStaff, freshRole } from "./directory/access";
import { refreshNative } from "./directory/native";

type Identity = { issuer: string; subject: string };

/** Local assignments survive session expiry. Only fresh roles can approve connections. */
export async function switchAccess(identity: Identity): Promise<"superadmin" | "user" | null> {
  if (!identity.subject || identity.issuer !== config().OIDC_ISSUER) return null;
  await refreshNative(getDb(), eq(users.directoryId, identity.subject));
  const [user] = await getDb()
    .select({ role: users.role, fresh: freshRole(new Date()) })
    .from(users)
    .where(and(eq(users.directoryId, identity.subject), assignedStaff()));
  if (!user) return null;
  if (user.fresh !== true) return config().DIRECTORY === "local" ? "user" : null;
  return user.role === "superadmin" ? "superadmin" : "user";
}

export async function switchIdentity(userId: string): Promise<Identity | null> {
  const [user] = await getDb()
    .select({ subject: users.directoryId })
    .from(users)
    .where(and(eq(users.id, userId), currentStaff()));
  return user?.subject ? { issuer: config().OIDC_ISSUER, subject: user.subject } : null;
}
