import { Hono } from "hono";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, or, type SQL } from "drizzle-orm";
import type { z } from "zod";
import {
  auditListQuerySchema,
  localAssignmentSchema,
  peopleQuerySchema,
  userListQuerySchema,
  type PeopleList,
  type User,
} from "@hub/shared/api/users";
import { roleSchema } from "@hub/shared/roles";
import { type checkResultSchema } from "@hub/shared/api/common";
import { getDb } from "../db/client";
import { auditLog, teams, users, userTeams } from "../db/schema";
import { audit } from "../core/audit";
import type { AppEnv } from "../http/env";
import { conflict } from "../http/errors";
import { idParam, jsonBody, queryOf, requireAdmin, requireSuperadmin, requireUser } from "../http/middleware";
import { directory } from "../directory";
import { assignLocal } from "../directory/local";
import { teamsOf } from "../directory/teams";
import { iso, isoRequired } from "../core/iso";

const router = new Hono<AppEnv>();

function search(q: string | undefined): SQL | undefined {
  if (!q) return undefined;
  const pattern = `%${q.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  return or(ilike(users.name, pattern), ilike(users.email, pattern));
}

/** Everyone with access, with their teams: the people list. */
router.get("/people", async (c) => {
  requireUser(c);
  const query = queryOf(c, peopleQuerySchema);
  const db = getDb();
  const inTeam = query.team
    ? inArray(
        users.id,
        db.select({ id: userTeams.userId }).from(userTeams).where(eq(userTeams.teamId, query.team)),
      )
    : undefined;
  const [rows, teamRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, email: users.email, image: users.image })
      .from(users)
      .where(and(isNotNull(users.role), search(query.q), inTeam))
      .orderBy(asc(users.name), asc(users.email))
      .limit(1000),
    db
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .where(eq(teams.isActive, true))
      .orderBy(asc(teams.name)),
  ]);
  const memberships = await teamsOf(
    db,
    rows.map((row) => row.id),
  );
  const body: PeopleList = {
    items: rows.map((row) => ({
      id: row.id,
      name: row.name.trim() || row.email,
      email: row.email,
      image: row.image,
      teams: memberships.get(row.id) ?? [],
    })),
    teams: teamRows,
  };
  return c.json(body);
});

/** Everyone the app knows, with their role and where it came from. */
router.get("/users", async (c) => {
  const actor = requireAdmin(c);
  const query = queryOf(c, userListQuerySchema);
  const access =
    query.access === "with"
      ? isNotNull(users.role)
      : query.access === "without"
        ? isNull(users.role)
        : undefined;
  const db = getDb();
  const rows = await db
    .select()
    .from(users)
    .where(and(access, search(query.q)))
    .orderBy(asc(users.name), asc(users.email))
    .limit(1000);
  const memberships = await teamsOf(
    db,
    rows.map((row) => row.id),
  );
  const items: User[] = rows.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    role: roleSchema.safeParse(row.role).data ?? null,
    localSubject:
      directory().mode === "local" &&
      row.id !== actor.id &&
      !row.staffDisabled &&
      (row.role !== "superadmin" || actor.role === "superadmin")
        ? row.directoryId
        : null,
    roleSource:
      row.roleSource === "directory" || row.roleSource === "sign_in" || row.roleSource === "local"
        ? row.roleSource
        : null,
    roleCheckedAt: iso(row.roleCheckedAt),
    lastSignInAt: iso(row.lastSignInAt),
    createdAt: isoRequired(row.createdAt),
    teams: memberships.get(row.id) ?? [],
  }));
  return c.json({ items });
});

router.put("/users/:id/access", async (c) => {
  const actor = requireAdmin(c);
  const id = idParam(c);
  const input = await jsonBody(c, localAssignmentSchema);
  await getDb().transaction((tx) => assignLocal(tx, actor, id, input));
  return c.json({ ok: true });
});

router.get("/directory", async (c) => {
  requireAdmin(c);
  return c.json(await directory().status());
});

router.post("/directory/sync", async (c) => {
  const actor = requireSuperadmin(c);
  const sync = directory().sync;
  if (!sync) throw conflict("Roles come from the sign-in; there is nothing to sync");
  const started = Date.now();
  let result: z.infer<typeof checkResultSchema>;
  try {
    const { people, skipped } = await sync.run();
    const message =
      `Synced ${people} people` +
      (skipped > 0 ? `; skipped ${skipped} disabled, conflicting or outdated entries` : "");
    result = { ok: true, message, latencyMs: Date.now() - started };
  } catch (error) {
    result = {
      ok: false,
      message: error instanceof Error ? error.message.slice(0, 300) : "The sync failed",
      latencyMs: Date.now() - started,
    };
  }
  await audit(getDb(), actor, {
    action: "directory.synced",
    entityType: "directory",
    summary: result.message,
  });
  return c.json(result);
});

/** Checks that the service account can read every role group and the teams group. */
router.post("/directory/check", async (c) => {
  requireSuperadmin(c);
  const sync = directory().sync;
  if (!sync) throw conflict("Roles come from the sign-in; there is nothing to check");
  const started = Date.now();
  try {
    await sync.check();
    return c.json({
      ok: true,
      message: "The service account can read every group",
      latencyMs: Date.now() - started,
    });
  } catch (error) {
    return c.json({
      ok: false,
      message: error instanceof Error ? error.message.slice(0, 300) : "The check failed",
      latencyMs: Date.now() - started,
    });
  }
});

router.get("/audit", async (c) => {
  requireSuperadmin(c);
  const query = queryOf(c, auditListQuerySchema);
  const [rows, [total]] = await Promise.all([
    getDb().select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(query.limit).offset(query.offset),
    getDb().select({ value: count() }).from(auditLog),
  ]);
  return c.json({
    items: rows.map((row) => ({
      id: row.id,
      createdAt: isoRequired(row.createdAt),
      actorEmail: row.actorEmail,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: row.summary,
    })),
    total: total?.value ?? 0,
  });
});

export default router;
