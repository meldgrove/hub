import { and, asc, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { ServiceToken, ServiceTokenCreated, TokenTeam } from "@hub/shared/api/agents";
import type { UserPrincipal } from "../auth/principal";
import { audit } from "../core/audit";
import { iso } from "../core/iso";
import type { Db, DbOrTx } from "../db/client";
import { credentials, credentialTeams, teams, users } from "../db/schema";
import { notFound, validationError } from "../http/errors";
import { CREDENTIAL_PREFIXES, hashToken, issueCredential, LAST_USED_RESOLUTION_MS } from "./credentials";
import type { ServicePrincipal } from "./principal";

/*
 * Service tokens: admins create them for bots such as Crew, which search the
 * knowledge API with them. A service token acts for no one: it reads what
 * every member may read (the shared index, without the modules that are
 * off), and what the teams an admin added to it read. It keeps working when
 * the admin who created it leaves, until it expires or an admin revokes it.
 */

const DAY_MS = 86_400_000;

type Row = typeof credentials.$inferSelect;

function view(row: Row, createdBy: string | null, tokenTeams: TokenTeam[]): ServiceToken {
  return {
    id: row.id,
    name: row.name,
    teams: tokenTeams,
    prefix: row.prefix,
    createdBy,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: iso(row.lastUsedAt),
    expiresAt: iso(row.expiresAt),
  };
}

/** The teams of these tokens, by token, by name. */
async function teamsOfTokens(db: DbOrTx, ids: string[]): Promise<Map<string, TokenTeam[]>> {
  const result = new Map<string, TokenTeam[]>();
  if (ids.length === 0) return result;
  const rows = await db
    .select({ credentialId: credentialTeams.credentialId, id: teams.id, name: teams.name })
    .from(credentialTeams)
    .innerJoin(teams, eq(teams.id, credentialTeams.teamId))
    .where(inArray(credentialTeams.credentialId, ids))
    .orderBy(asc(teams.name));
  for (const row of rows) {
    const list = result.get(row.credentialId) ?? [];
    list.push({ id: row.id, name: row.name });
    result.set(row.credentialId, list);
  }
  return result;
}

/** The service tokens that are not revoked (expired ones too), newest first. */
export async function listServiceTokens(db: DbOrTx): Promise<ServiceToken[]> {
  const rows = await db
    .select({ credential: credentials, createdBy: users.email })
    .from(credentials)
    .leftJoin(users, eq(users.id, credentials.createdById))
    .where(and(eq(credentials.kind, "service"), isNull(credentials.revokedAt)))
    .orderBy(desc(credentials.createdAt));
  const tokenTeams = await teamsOfTokens(
    db,
    rows.map((row) => row.credential.id),
  );
  return rows.map((row) => view(row.credential, row.createdBy, tokenTeams.get(row.credential.id) ?? []));
}

/** The teams an admin can add to a token: the active ones, by name. */
export async function activeTeams(db: DbOrTx): Promise<TokenTeam[]> {
  return db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(eq(teams.isActive, true))
    .orderBy(asc(teams.name));
}

/** Gives a token exactly these teams (active ones); their names, for the audit log. */
async function putTeams(tx: DbOrTx, credentialId: string, teamIds: readonly string[]): Promise<string[]> {
  const wanted = [...new Set(teamIds)];
  const found =
    wanted.length === 0
      ? []
      : await tx
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(and(inArray(teams.id, wanted), eq(teams.isActive, true)))
          .orderBy(asc(teams.name));
  if (found.length !== wanted.length) throw validationError({ teamIds: "Choose teams from the list" });
  await tx.delete(credentialTeams).where(eq(credentialTeams.credentialId, credentialId));
  if (found.length > 0) {
    await tx.insert(credentialTeams).values(found.map((team) => ({ credentialId, teamId: team.id })));
  }
  return found.map((team) => team.name);
}

const teamList = (names: string[]) => names.map((name) => `“${name}”`).join(", ");

/** A new service token; its `secret` is returned once and never stored. */
export async function createServiceToken(
  db: Db,
  actor: UserPrincipal,
  input: { name: string; expiresInDays: number | null; teamIds: readonly string[] },
): Promise<ServiceTokenCreated> {
  return db.transaction(async (tx) => {
    const issued = await issueCredential(tx, {
      kind: "service",
      name: input.name,
      userId: null,
      createdById: actor.id,
      expiresAt: input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * DAY_MS),
    });
    const names = await putTeams(tx, issued.id, input.teamIds);
    await audit(tx, actor, {
      action: "service_token.created",
      entityType: "service_token",
      entityId: issued.id,
      summary:
        names.length > 0
          ? `Created the service token “${input.name}” with the teams ${teamList(names)}`
          : `Created the service token “${input.name}”`,
    });
    const [row] = await tx.select().from(credentials).where(eq(credentials.id, issued.id));
    const tokenTeams = await teamsOfTokens(tx, [issued.id]);
    return { ...view(row!, actor.email, tokenTeams.get(issued.id) ?? []), secret: issued.secret };
  });
}

/** Replaces the teams of a token: its bot reads what they read from its next request on. */
export async function setServiceTokenTeams(
  db: Db,
  actor: UserPrincipal,
  id: string,
  teamIds: readonly string[],
): Promise<ServiceToken> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ credential: credentials, createdBy: users.email })
      .from(credentials)
      .leftJoin(users, eq(users.id, credentials.createdById))
      .where(and(eq(credentials.id, id), eq(credentials.kind, "service"), isNull(credentials.revokedAt)))
      .for("update", { of: credentials });
    if (!row) throw notFound("This token does not exist or was revoked already");
    const names = await putTeams(tx, id, teamIds);
    await audit(tx, actor, {
      action: "service_token.teams_changed",
      entityType: "service_token",
      entityId: id,
      summary:
        names.length > 0
          ? `Set the teams of the service token “${row.credential.name}” to ${teamList(names)}`
          : `Removed every team from the service token “${row.credential.name}”`,
    });
    const tokenTeams = await teamsOfTokens(tx, [id]);
    return view(row.credential, row.createdBy, tokenTeams.get(id) ?? []);
  });
}

/** Ends a service token at once; bots that use it get 401 from then on. */
export async function revokeServiceToken(db: Db, actor: UserPrincipal, id: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(credentials)
      .set({ revokedAt: new Date() })
      .where(and(eq(credentials.id, id), eq(credentials.kind, "service"), isNull(credentials.revokedAt)))
      .returning({ name: credentials.name });
    if (!row) throw notFound("This token does not exist or was revoked already");
    await audit(tx, actor, {
      action: "service_token.revoked",
      entityType: "service_token",
      entityId: id,
      summary: `Revoked the service token “${row.name}”`,
    });
  });
}

/**
 * The bot of a service token (`Authorization: Bearer hub_svc_…`), or null
 * when the token is unknown, expired or revoked.
 */
export async function resolveServiceToken(db: DbOrTx, token: string): Promise<ServicePrincipal | null> {
  if (!token.startsWith(CREDENTIAL_PREFIXES.service) || token.length > 200) return null;
  const now = new Date();
  const [row] = await db
    .select({ id: credentials.id, name: credentials.name, lastUsedAt: credentials.lastUsedAt })
    .from(credentials)
    .where(
      and(
        eq(credentials.tokenHash, hashToken(token)),
        eq(credentials.kind, "service"),
        isNull(credentials.revokedAt),
        or(isNull(credentials.expiresAt), gt(credentials.expiresAt, now)),
      ),
    );
  if (!row) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await db.update(credentials).set({ lastUsedAt: now }).where(eq(credentials.id, row.id));
  }
  const active = await db
    .select({ id: credentialTeams.teamId })
    .from(credentialTeams)
    .innerJoin(teams, eq(teams.id, credentialTeams.teamId))
    .where(and(eq(credentialTeams.credentialId, row.id), eq(teams.isActive, true)));
  return { kind: "service", credentialId: row.id, name: row.name, teams: active.map((team) => team.id) };
}
