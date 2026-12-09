import { and, eq, notInArray, sql } from "drizzle-orm";
import type { User } from "@hub/shared/api/users";
import type { Role } from "@hub/shared/roles";
import { config } from "../config";
import type { Db } from "../db/client";
import { users } from "../db/schema";
import { logger } from "../logger";

/**
 * Makes every address in ADMIN_EMAILS an admin, so the first person can sign
 * in before the groups exist and an installation can always be recovered.
 */
export async function ensureEnvironmentAdmins(db: Db) {
  const emails = config().adminEmails;
  // Addresses taken out of ADMIN_EMAILS lose the role; their groups decide
  // again at the next sign-in or directory sync.
  await db
    .update(users)
    .set({ role: null, roleSource: null, updatedAt: sql`now()` })
    .where(
      and(
        eq(users.roleSource, "environment"),
        emails.length > 0 ? notInArray(users.email, emails) : sql`true`,
      ),
    );
  for (const email of emails) {
    await db
      .insert(users)
      .values({ email, name: "", role: "admin", roleSource: "environment", roleCheckedAt: new Date() })
      .onConflictDoUpdate({
        target: users.email,
        set: { role: "admin", roleSource: "environment", updatedAt: sql`now()` },
      });
  }
  if (emails.length > 0) logger.info({ count: emails.length }, "admins from ADMIN_EMAILS ensured");
}

export function isEnvironmentAdmin(email: string): boolean {
  return config().adminEmails.includes(email.toLowerCase());
}

export type RoleSource = NonNullable<User["roleSource"]>;

/** A person's role and where it came from: ADMIN_EMAILS first, then their groups. */
export function grantedRole(
  email: string,
  fromGroups: Role | null,
  source: Exclude<RoleSource, "environment">,
): { role: Role | null; roleSource: RoleSource | null } {
  if (isEnvironmentAdmin(email)) return { role: "admin", roleSource: "environment" };
  return fromGroups ? { role: fromGroups, roleSource: source } : { role: null, roleSource: null };
}
