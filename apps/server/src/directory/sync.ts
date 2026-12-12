import { and, eq, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { highestRole, type Role } from "@hub/shared/roles";
import type { DirectoryStatus } from "@hub/shared/api/directory";
import { config } from "../config";
import { getDb, type DbOrTx } from "../db/client";
import { settings, users } from "../db/schema";
import { putSetting } from "../core/settings";
import { logger } from "../logger";
import { roleGroups } from "./groups";
import { displayNameOf, type KeycloakClient, type KeycloakUser } from "./keycloak";
import { requireAuthority, revokeStaff } from "./access";
import { deactivateOtherTeams, setUserTeams, upsertTeam } from "./teams";

const lastSyncSchema = z.object({
  at: z.string(),
  ok: z.boolean(),
  message: z.string(),
  people: z.number().int(),
  skipped: z.number().int().default(0),
});

export async function directoryStatus(
  db: DbOrTx,
  mode: DirectoryStatus["mode"],
  syncMinutes: number | null,
): Promise<DirectoryStatus> {
  const settingsRow = await db.select().from(settings).where(eq(settings.key, "directory"));
  const lastSync = lastSyncSchema.safeParse(settingsRow[0]?.value);
  const groups = roleGroups();
  return {
    mode,
    groups:
      mode === "local"
        ? { member: null, admin: null, teams: null }
        : { member: groups.member, admin: groups.admin, teams: config().GROUP_TEAMS },
    syncMinutes,
    lastSync: lastSync.success ? lastSync.data : null,
  };
}

type Found = { user: KeycloakUser; roles: Set<Role> };
type FoundTeam = { id: string; name: string; members: Set<string> };

/**
 * DIRECTORY=keycloak: reads the members of every role group and of every
 * team (the direct subgroups of GROUP_TEAMS), and updates everyone's role and
 * teams, so people are known before they ever sign in. People who left every
 * group lose their role; teams that are gone become inactive. Runs in one
 * transaction under a lock, so two processes never sync at once. `skipped`
 * counts disabled accounts and identity conflicts. Email can veto an update
 * but it can never bind a new subject to an existing account.
 */
export async function syncDirectory(client: KeycloakClient): Promise<{ people: number; skipped: number }> {
  const db = getDb();
  try {
    const checkedAt = new Date();
    const found = new Map<string, Found>();
    for (const [role, path] of Object.entries(roleGroups()) as [Role, string | null][]) {
      if (!path) continue;
      for (const [id, user] of await client.membersOf(path)) {
        const entry = found.get(id) ?? { user, roles: new Set<Role>() };
        entry.roles.add(role);
        found.set(id, entry);
      }
    }
    const teamsGroup = config().GROUP_TEAMS;
    const foundTeams: FoundTeam[] = [];
    if (teamsGroup) {
      for (const group of await client.subgroups(teamsGroup)) {
        const members = await client.membersOfId(group.id);
        foundTeams.push({ id: group.id, name: group.name, members: new Set(members.keys()) });
      }
    }
    const people = [...found.values()].filter(
      (entry) => entry.user.enabled !== false && entry.user.email?.includes("@"),
    );
    const counts = await db.transaction(async (tx) => {
      const [lock] = await tx
        .execute<{ locked: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtext('hub.directory_sync')) as locked`,
        )
        .then((result) => result.rows);
      if (!lock?.locked) return null;
      await requireAuthority(tx);
      const changed: string[] = [];
      const userIds = new Map<string, string>();
      let skipped = 0;
      const skip = (userId: string, reason: "subject_conflict" | "disabled" | "stale") => {
        logger.warn({ userId, reason }, "directory sync: skipped an account");
        skipped += 1;
      };
      for (const { user, roles } of people) {
        const email = user.email!.trim().toLowerCase();
        const name = displayNameOf(user);
        const columns = {
          id: users.id,
          email: users.email,
          directoryId: users.directoryId,
          disabled: users.staffDisabled,
          role: users.role,
          checkedAt: users.roleCheckedAt,
        };
        /** Only the exact subject may update the existing entry. */
        const find = async () => {
          const [bySubject] = await tx
            .select(columns)
            .from(users)
            .where(eq(users.directoryId, user.id))
            .for("update");
          if (bySubject) return bySubject;
          const [byEmail] = await tx.select(columns).from(users).where(eq(users.email, email)).for("update");
          return byEmail;
        };
        const values = {
          name,
          role: highestRole(roles),
          roleSource: "directory",
          roleCheckedAt: checkedAt,
          directoryId: user.id,
          updatedAt: new Date(),
        };
        let existing = await find();
        if (!existing) {
          const [created] = await tx
            .insert(users)
            .values({ email, ...values })
            .onConflictDoNothing()
            .returning({ id: users.id });
          if (created) {
            userIds.set(user.id, created.id);
            continue;
          }
          // A first sign-in created the person since the read above.
          existing = await find();
          if (!existing) throw new Error("directory sync: a new entry conflicts with one it cannot find");
        }
        if (existing.directoryId !== user.id || existing.disabled) {
          skip(existing.id, existing.disabled ? "disabled" : "subject_conflict");
          continue;
        }
        if (existing.checkedAt && existing.checkedAt > checkedAt) {
          skip(existing.id, "stale");
          continue;
        }
        if (existing.role && existing.role !== values.role) changed.push(existing.id);
        // A new email address only when no one else has it.
        const [taken] =
          existing.email === email
            ? []
            : await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
        await tx
          .update(users)
          .set({ ...values, ...(taken ? {} : { email }) })
          .where(eq(users.id, existing.id));
        userIds.set(user.id, existing.id);
      }
      // A newer sign-in must not be overwritten by this sync's older snapshot.
      const ids = [...userIds.values()];
      const removed = await tx
        .update(users)
        .set({ role: null, roleSource: null, roleCheckedAt: checkedAt, updatedAt: new Date() })
        .where(
          and(
            isNotNull(users.role),
            or(isNull(users.roleCheckedAt), lte(users.roleCheckedAt, checkedAt)),
            ids.length > 0 ? notInArray(users.id, ids) : undefined,
          ),
        )
        .returning({ id: users.id });
      for (const { id } of removed) await setUserTeams(tx, id, []);
      await revokeStaff(tx, [...changed, ...removed.map((person) => person.id)]);

      if (teamsGroup) {
        const teamIds = new Map<string, string>();
        for (const team of foundTeams) teamIds.set(team.id, await upsertTeam(tx, team.id, team.name));
        await deactivateOtherTeams(
          tx,
          foundTeams.map((team) => team.id),
        );
        for (const [keycloakId, userId] of userIds) {
          const memberOf = foundTeams
            .filter((team) => team.members.has(keycloakId))
            .map((team) => teamIds.get(team.id)!);
          await setUserTeams(tx, userId, memberOf);
        }
      } else {
        await deactivateOtherTeams(tx, []);
        for (const userId of userIds.values()) await setUserTeams(tx, userId, []);
      }

      const synced = people.length - skipped;
      await putSetting(tx, "directory", {
        at: new Date().toISOString(),
        ok: true,
        message:
          `Synced ${synced} people and ${foundTeams.length} teams` +
          (skipped > 0 ? `; skipped ${skipped} disabled, conflicting or outdated entries` : ""),
        people: synced,
        skipped,
      });
      return { people: synced, skipped };
    });
    if (counts === null) {
      logger.info("directory sync skipped: another process is syncing");
      return { people: 0, skipped: 0 };
    }
    logger.info({ ...counts, teams: foundTeams.length }, "directory synced");
    return counts;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Unknown error";
    await putSetting(db, "directory", {
      at: new Date().toISOString(),
      ok: false,
      message,
      people: 0,
      skipped: 0,
    }).catch(() => undefined);
    throw error;
  }
}
