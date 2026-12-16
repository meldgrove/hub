import { and, eq, inArray, sql } from "drizzle-orm";
import type { LocalAssignment } from "@hub/shared/api/users";
import { config } from "../config";
import type { UserPrincipal } from "../auth/principal";
import { audit } from "../core/audit";
import type { Tx } from "../db/client";
import { users } from "../db/schema";
import { conflict, forbidden } from "../http/errors";
import { currentStaff, rosterAccess, requireAuthority, revokeStaff } from "./access";
import { setUserTeams, upsertTeam } from "./teams";

export function localTeamKey(name: string) {
  return `local:${name.toLowerCase()}`;
}

/** Null actor is reserved for the operator's reviewed first admin or recovery. */
export async function assignLocal(tx: Tx, actor: UserPrincipal | null, id: string, input: LocalAssignment) {
  if (config().DIRECTORY !== "local") throw conflict("Local assignments are off");
  await requireAuthority(tx);
  let canManageSuperadmins = actor === null;
  if (actor) {
    if (actor.id === id) throw forbidden("Ask another admin to change your access");
    const [admin] = await tx
      .select({ role: users.role })
      .from(users)
      .where(and(eq(users.id, actor.id), inArray(users.role, ["admin", "superadmin"]), currentStaff()))
      .for("share");
    if (!admin) throw forbidden();
    canManageSuperadmins = admin.role === "superadmin";
  }
  const [person] = await tx
    .select()
    .from(users)
    .where(and(eq(users.id, id), input.role ? rosterAccess(input.subject) : undefined))
    .for("update");
  if (!person || person.staffDisabled || person.directoryId !== input.subject)
    throw conflict("The OIDC identity has changed or is disabled");
  if (!canManageSuperadmins && (person.role === "superadmin" || input.role === "superadmin"))
    throw forbidden("Only superadmins can manage superadmin access");
  const teamIds: string[] = [];
  for (const name of input.teams) teamIds.push(await upsertTeam(tx, localTeamKey(name), name));
  await revokeStaff(tx, [id]);
  await setUserTeams(tx, id, teamIds);
  await tx
    .update(users)
    .set({
      role: input.role,
      ...(config().IAM_BUNDLED && { nativeRights: null }),
      roleSource: input.role ? "local" : null,
      // Record an explicit denial. A new role must be confirmed by a fresh OIDC sign-in.
      roleCheckedAt: input.role ? null : new Date(),
      updatedAt: sql`now()`,
    })
    .where(eq(users.id, id));
  await audit(tx, actor, {
    action: actor ? "staff.assigned" : "staff.admin",
    entityType: "user",
    entityId: id,
    summary: `Assigned ${input.role ?? "no access"} and ${teamIds.length} teams. Ended sessions and grants.`,
  });
}
