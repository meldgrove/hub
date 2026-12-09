import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { teams, userTeams } from "../db/schema";
import type { ClaimTeam } from "./groups";

/** Creates or renames a team by its directory ID and returns its ID. */
export async function upsertTeam(db: DbOrTx, directoryId: string, name: string): Promise<string> {
  const [row] = await db
    .insert(teams)
    .values({ directoryId, name })
    .onConflictDoUpdate({
      target: teams.directoryId,
      set: { name, isActive: true, updatedAt: sql`now()` },
    })
    .returning({ id: teams.id });
  return row!.id;
}

/** Replaces a person's teams. */
export async function setUserTeams(db: DbOrTx, userId: string, teamIds: readonly string[]) {
  await db
    .delete(userTeams)
    .where(
      teamIds.length > 0
        ? and(eq(userTeams.userId, userId), notInArray(userTeams.teamId, [...teamIds]))
        : eq(userTeams.userId, userId),
    );
  if (teamIds.length > 0) {
    await db
      .insert(userTeams)
      .values(teamIds.map((teamId) => ({ userId, teamId })))
      .onConflictDoNothing();
  }
}

/**
 * DIRECTORY=oidc: the teams of a sign-in, from the groups claim. Teams are
 * keyed by their group path; without a full list, none becomes inactive.
 */
export async function setClaimTeams(db: DbOrTx, userId: string, found: readonly ClaimTeam[]) {
  const ids: string[] = [];
  for (const team of found) ids.push(await upsertTeam(db, team.path, team.name));
  await setUserTeams(db, userId, ids);
}

/** DIRECTORY=keycloak: teams the sync no longer finds become inactive. */
export async function deactivateOtherTeams(db: DbOrTx, directoryIds: readonly string[]) {
  await db
    .update(teams)
    .set({ isActive: false, updatedAt: sql`now()` })
    .where(
      directoryIds.length > 0
        ? and(eq(teams.isActive, true), notInArray(teams.directoryId, [...directoryIds]))
        : eq(teams.isActive, true),
    );
}

/** The active teams of these people, by person. */
export async function teamsOf(
  db: DbOrTx,
  userIds: readonly string[],
): Promise<Map<string, { id: string; name: string }[]>> {
  const result = new Map<string, { id: string; name: string }[]>();
  if (userIds.length === 0) return result;
  const rows = await db
    .select({ userId: userTeams.userId, id: teams.id, name: teams.name })
    .from(userTeams)
    .innerJoin(teams, eq(teams.id, userTeams.teamId))
    .where(and(inArray(userTeams.userId, [...userIds]), eq(teams.isActive, true)))
    .orderBy(teams.name);
  for (const row of rows) {
    const list = result.get(row.userId) ?? [];
    list.push({ id: row.id, name: row.name });
    result.set(row.userId, list);
  }
  return result;
}
