import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import type { ServiceToken, ServiceTokenCreated } from "@hub/shared/api/agents";
import type { UserPrincipal } from "../auth/principal";
import { audit } from "../core/audit";
import { iso } from "../core/iso";
import type { Db, DbOrTx } from "../db/client";
import { credentials, users } from "../db/schema";
import { notFound } from "../http/errors";
import { CREDENTIAL_PREFIXES, hashToken, issueCredential, LAST_USED_RESOLUTION_MS } from "./credentials";
import type { ServicePrincipal } from "./principal";

/*
 * Service tokens: admins create them for bots such as Crew, which search the
 * knowledge API with them. A service token acts for no one: it reads what
 * every member may read (the shared index, without the modules that are
 * off), and it keeps working when the admin who created it leaves, until it
 * expires or an admin revokes it.
 */

const DAY_MS = 86_400_000;

type Row = typeof credentials.$inferSelect;

function view(row: Row, createdBy: string | null): ServiceToken {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdBy,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: iso(row.lastUsedAt),
    expiresAt: iso(row.expiresAt),
  };
}

/** The service tokens that are not revoked (expired ones too), newest first. */
export async function listServiceTokens(db: DbOrTx): Promise<ServiceToken[]> {
  const rows = await db
    .select({ credential: credentials, createdBy: users.email })
    .from(credentials)
    .leftJoin(users, eq(users.id, credentials.createdById))
    .where(and(eq(credentials.kind, "service"), isNull(credentials.revokedAt)))
    .orderBy(desc(credentials.createdAt));
  return rows.map((row) => view(row.credential, row.createdBy));
}

/** A new service token; its `secret` is returned once and never stored. */
export async function createServiceToken(
  db: Db,
  actor: UserPrincipal,
  input: { name: string; expiresInDays: number | null },
): Promise<ServiceTokenCreated> {
  return db.transaction(async (tx) => {
    const issued = await issueCredential(tx, {
      kind: "service",
      name: input.name,
      userId: null,
      createdById: actor.id,
      expiresAt: input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * DAY_MS),
    });
    await audit(tx, actor, {
      action: "service_token.created",
      entityType: "service_token",
      entityId: issued.id,
      summary: `Created the service token “${input.name}”`,
    });
    const [row] = await tx.select().from(credentials).where(eq(credentials.id, issued.id));
    return { ...view(row!, actor.email), secret: issued.secret };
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
  return { kind: "service", credentialId: row.id, name: row.name };
}
