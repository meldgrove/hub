import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { CrmAccount } from "@hub/shared/api/crm";
import type { UserPrincipal } from "../../auth/principal";
import { hashToken } from "../../agents/credentials";
import { config } from "../../config";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getDb, type DbOrTx } from "../../db/client";
import { conflict, forbidden } from "../../http/errors";
import { connectionRequests, connections } from "./schema";
import { crmPolicy, currentMember, sameInstallation } from "./crm-policy";
import { COMBINED, SCOPE, authorizationUrl, issue, revoke, type Issued } from "./crm-provider";
import { getConnection, removeExpiredRequests, saveConnection, type StoredConnection } from "./store";

const PENDING = "crm-confirm";
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const nonce = () => randomBytes(32).toString("base64url");
const pendingKey = (session: string) => hashToken(PENDING + session);
type Attempt = {
  scope: string;
  verifier: string;
  session: string;
  installation: string;
  previous: string | null;
};
type Pending = { id: string; installation: string; previous: string | null; tokens: Issued };

async function enabled(db: DbOrTx, userId: string) {
  const policy = await crmPolicy(db);
  if (!policy.installation || !policy.origin || !(await currentMember(db, userId)))
    throw forbidden("CRM lookup is unavailable for this account");
  return { installation: policy.installation, origin: policy.origin };
}

/** Session-bound PKCE, with the original installation and link revision encrypted alongside the verifier. */
export async function begin(user: UserPrincipal, followUps = false) {
  const db = getDb();
  const { installation, origin } = await enabled(db, user.id);
  const session = user.sessionId;
  if (!session) throw forbidden();
  const previous = (await getConnection(db, user.id, "crm"))?.id ?? null;
  const state = nonce();
  const verifier = nonce();
  await removeExpiredRequests(db);
  const attempt: Attempt = { scope: followUps ? COMBINED : SCOPE, verifier, session, installation, previous };
  await db.insert(connectionRequests).values({
    state: hashToken(state),
    userId: user.id,
    provider: "crm",
    codeVerifier: encryptSecret(JSON.stringify(attempt)),
    expiresAt: minutesFromNow(10),
  });
  return authorizationUrl(
    origin,
    state,
    createHash("sha256").update(verifier).digest("base64url"),
    attempt.scope,
  );
}

/** One-time callback. Hold the credentials privately until the person confirms the displayed CRM account. */
export async function callback(user: UserPrincipal, state: string, code: string | undefined) {
  const db = getDb();
  const [row] = await db
    .delete(connectionRequests)
    .where(
      and(
        eq(connectionRequests.provider, "crm"),
        eq(connectionRequests.state, hashToken(state)),
        eq(connectionRequests.userId, user.id),
        gt(connectionRequests.expiresAt, new Date()),
      ),
    )
    .returning();
  if (!row?.codeVerifier || !user.sessionId) return "failed";
  const attempt: Attempt = JSON.parse(decryptSecret(row.codeVerifier));
  const { installation, origin } = await enabled(db, user.id);
  if (attempt.session !== user.sessionId || installation !== attempt.installation) return "failed";
  if (!code) return "cancelled";
  const tokens = await issue(origin, { code, verifier: attempt.verifier }, AbortSignal.timeout(10_000));
  if (tokens.scope !== (attempt.scope ?? SCOPE)) {
    await revoke(origin, tokens.refresh_token);
    return "failed";
  }
  const pending: Pending = { id: randomUUID(), previous: attempt.previous, installation, tokens };
  const values = { codeVerifier: encryptSecret(JSON.stringify(pending)), expiresAt: minutesFromNow(5) };
  await db
    .insert(connectionRequests)
    .values({
      state: pendingKey(user.sessionId),
      userId: user.id,
      provider: PENDING,
      ...values,
    })
    .onConflictDoUpdate({ target: connectionRequests.state, set: values });
  return "pending";
}

const pendingWhere = (user: UserPrincipal) =>
  and(
    eq(connectionRequests.state, pendingKey(user.sessionId ?? "")),
    eq(connectionRequests.userId, user.id),
    eq(connectionRequests.provider, PENDING),
    gt(connectionRequests.expiresAt, new Date()),
  );

export function binding(row: StoredConnection, version: string) {
  return hashToken(JSON.stringify([row.userId, row.id, row.accountId, version]));
}

export async function accountStatus(
  user: UserPrincipal,
  row: StoredConnection | undefined,
): Promise<CrmAccount | undefined> {
  const db = getDb();
  const policy = await crmPolicy(db);
  if (!policy.enabled && !row) return;
  const [request] = await db.select().from(connectionRequests).where(pendingWhere(user));
  const pending: Pending | null = request?.codeVerifier
    ? JSON.parse(decryptSecret(request.codeVerifier))
    : null;
  const active = row && sameInstallation(row, policy) && row.status === "active";
  return {
    origin: policy.enabled ? policy.origin : null,
    account: row?.accountName ?? null,
    connected: !!active,
    followUps: !!active && row.scopes === COMBINED,
    binding: active ? binding(row, policy.installation!) : null,
    pending:
      pending && pending.installation === policy.installation && pending.previous === (row?.id ?? null)
        ? { id: pending.id, name: pending.tokens.account.name, followUps: pending.tokens.scope === COMBINED }
        : null,
  };
}

const own = (userId: string) => and(eq(connections.userId, userId), eq(connections.provider, "crm"));

async function revokeRemoved(row: StoredConnection | undefined) {
  const origin = config().CRM_ORIGIN;
  if (row?.refreshToken && origin && row.details.origin === origin) {
    await revoke(origin, decryptSecret(row.refreshToken));
  }
}

export async function confirm(user: UserPrincipal, id: string, approve: boolean) {
  const result = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"crm:" + user.id}))`);
    const { installation, origin } = await enabled(tx, user.id);
    const [request] = await tx.delete(connectionRequests).where(pendingWhere(user)).returning();
    const expired = conflict("Start connecting CRM again", "crm_expired");
    if (!request?.codeVerifier) throw expired;
    const pending: Pending = JSON.parse(decryptSecret(request.codeVerifier));
    if (pending.id !== id || pending.installation !== installation) throw expired;
    const { tokens } = pending;
    if (!approve) return { cancelled: tokens.refresh_token, origin };
    const [old] = await tx.delete(connections).where(own(user.id)).returning();
    if (pending.previous !== (old?.id ?? null)) throw expired;
    // A new connection ID invalidates all older AI approvals, even for the same CRM account.
    await saveConnection(tx, {
      userId: user.id,
      provider: "crm",
      accountId: tokens.account.id,
      accountName: tokens.account.name,
      tokens: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: new Date(tokens.expiresAt),
        scopes: tokens.scope.split(" "),
      },
      details: { installation, origin, hub: config().APP_URL },
    });
    return { old };
  });
  if (result.cancelled) await revoke(result.origin, result.cancelled);
  else await revokeRemoved(result.old);
}

export async function disconnect(userId: string) {
  const { old, pending } = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"crm:" + userId}))`);
    const pending = await tx
      .delete(connectionRequests)
      .where(
        and(eq(connectionRequests.userId, userId), inArray(connectionRequests.provider, ["crm", PENDING])),
      )
      .returning();
    const [old] = await tx.delete(connections).where(own(userId)).returning();
    return { old, pending };
  });
  // Revocation at the CRM is best effort. The Hub has already erased the link.
  await revokeRemoved(old);
  const { origin, installation } = await crmPolicy(getDb());
  if (origin)
    for (const request of pending) {
      if (request.provider !== PENDING || !request.codeVerifier) continue;
      const data: Pending = JSON.parse(decryptSecret(request.codeVerifier));
      if (data.installation === installation) await revoke(origin, data.tokens.refresh_token);
    }
}
