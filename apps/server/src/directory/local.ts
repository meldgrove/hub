import { and, eq, sql } from "drizzle-orm";
import type { LocalAssignment } from "@hub/shared/api/users";
import { config } from "../config";
import type { UserPrincipal } from "../auth/principal";
import { audit } from "../core/audit";
import type { Tx } from "../db/client";
import { users } from "../db/schema";
import { conflict, forbidden } from "../http/errors";
import { currentStaff, requireAuthority, revokeStaff } from "./access";
import { setUserTeams, upsertTeam } from "./teams";

export function localTeamKey(name: string) {
  return `local:${name.toLowerCase()}`;
}

/** Null actor is reserved for the operator's reviewed first admin or recovery. */
export async function assignLocal(tx: Tx, actor: UserPrincipal | null, id: string, input: LocalAssignment) {
  if (config().DIRECTORY !== "local") throw conflict("Local assignments are off");
  await requireAuthority(tx);
  if (actor) {
    if (actor.id === id) throw forbidden("Ask another admin to change your access");
    const [admin] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, actor.id), eq(users.role, "admin"), currentStaff()))
      .for("share");
    if (!admin) throw forbidden();
  }
  const [person] = await tx.select().from(users).where(eq(users.id, id)).for("update");
  if (!person || person.staffDisabled || person.directoryId !== input.subject)
    throw conflict("The OIDC identity has changed or is disabled");
  const teamIds: string[] = [];
  for (const name of input.teams) teamIds.push(await upsertTeam(tx, localTeamKey(name), name));
  await revokeStaff(tx, [id]);
  await setUserTeams(tx, id, teamIds);
  await tx
    .update(users)
    .set({
      role: input.role,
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
