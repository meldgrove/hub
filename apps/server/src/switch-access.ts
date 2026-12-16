import { and, eq } from "drizzle-orm";
import { config } from "./config";
import { getDb } from "./db/client";
import { users } from "./db/schema";
import { assignedStaff, currentStaff, freshRole } from "./directory/access";
import { roleFromGroups } from "./directory/groups";
import { refreshNative } from "./directory/native";

type Identity = { issuer: string; subject: string };

async function assignment(identity: Identity) {
  if (!identity.subject || identity.issuer !== config().OIDC_ISSUER) return null;
  await refreshNative(getDb(), eq(users.directoryId, identity.subject));
  const [user] = await getDb()
    .select({ role: users.role, fresh: freshRole(new Date()) })
    .from(users)
    .where(and(eq(users.directoryId, identity.subject), assignedStaff()));
  if (config().IAM_BUNDLED && user?.fresh !== true) return null;
  return user;
}

// A peer can show the Hub shortcut after a missed sync if live Keycloak
// groups still match. Only a fresh stored role can authorize a connection.
export async function showHubShortcut(identity: Identity, groups: () => Promise<string[]>) {
  const user = await assignment(identity);
  if (!user) return false;
  if (user.fresh === true || config().DIRECTORY === "local") return true;
  return config().DIRECTORY === "keycloak" && !!roleFromGroups(await groups());
}

export async function switchAccess(identity: Identity): Promise<"superadmin" | "user" | null> {
  const user = await assignment(identity);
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
