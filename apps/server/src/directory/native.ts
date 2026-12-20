import { createHash } from "node:crypto";
import { and, eq, gt, lt, or, sql, type SQL } from "drizzle-orm";
import { decodeProtectedHeader } from "jose";
import { z } from "zod";
import { config } from "../config";
import type { DbOrTx, Tx } from "../db/client";
import { sessions, users } from "../db/schema";
import { assignedStaff, revokeStaff } from "./access";
import { roleFromGroups } from "./groups";
import { setUserTeams } from "./teams";

export const NATIVE_SESSION_MS = 12 * 60 * 60_000;
const RECHECK_MS = 5 * 60_000;
const providerId = z.string().regex(/^\d{1,32}$/);
const bundledClaims = z.object({
  sid: providerId,
  sub: providerId,
  auth_time: z.int().positive(),
  iat: z.int().positive(),
  exp: z.int().positive(),
});
const text = z
  .string()
  .min(1)
  .refine((value) => !value.includes("\0"));
const groups = z.array(text);
const claims = z.object({
  sid: text,
  mg_rev: text,
  mg_protected: z.boolean(),
  auth_time: z.int().positive(),
  groups,
});
const activeStatus = z.object({
  active: z.literal(true),
  sub: text,
  revision: text,
  protected: z.boolean(),
  groups,
});

// Group approvals carry the identity revision, membership digest and optional
// post-recovery approval. Compare the entire value at every access check.
export const individualRevision = z.string().regex(/^\d+:\d+$/);
export const bundledRevision = z.union([
  individualRevision,
  z.string().regex(/^rule:\d{1,32}:\d{1,32}:[a-f0-9]{32}:\d{0,32}$/),
]);
const bundledApproval = activeStatus.extend({
  issuer: z.string(),
  client_id: z.string(),
  sub: providerId,
  revision: bundledRevision,
});

/** Only IAM can confirm a live passkey session. Personal grants have no browser. */
async function bundledStatus(sub: string, sid?: string) {
  const { IAM_ZITADEL_TOKEN, IAM_ORIGIN, OIDC_ISSUER: issuer, OIDC_CLIENT_ID: client_id } = config();
  if (!IAM_ZITADEL_TOKEN || !IAM_ORIGIN) return "unavailable";
  try {
    const response = await fetch(IAM_ORIGIN + "/api/v1/bundled/status", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + IAM_ZITADEL_TOKEN },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
      body: JSON.stringify({ issuer, client_id, sub, sid }),
    });
    if (!response.ok) return "unavailable";
    const data: unknown = await response.json();
    if (z.object({ active: z.literal(false) }).safeParse(data).success) return "inactive";
    const status = bundledApproval.safeParse(data);
    if (
      !status.success ||
      status.data.issuer !== issuer ||
      status.data.client_id !== client_id ||
      status.data.sub !== sub
    )
      return "unavailable";
    return status.data;
  } catch {
    return "unavailable";
  }
}

/** Bind the verified ZITADEL identity to the matching IAM roster revision, never to token groups. */
export async function bundledSession(token: string | null | undefined, payload: Record<string, unknown>) {
  try {
    if (!token || decodeProtectedHeader(token).alg !== "RS256") return null;
  } catch {
    return null;
  }
  const parsed = bundledClaims.safeParse(payload);
  if (!parsed.success) return null;
  const { sub, sid, auth_time, iat, exp } = parsed.data;
  const checkedAt = new Date();
  const now = checkedAt.getTime();
  const expiresAt = new Date(Math.min(auth_time * 1000, now) + NATIVE_SESSION_MS);
  if (auth_time > iat || iat * 1000 > now + 30_000) return null;
  if (exp * 1000 <= now || expiresAt <= checkedAt) return "expired" as const;
  const status = await bundledStatus(sub, sid);
  if (typeof status === "string")
    return status === "inactive" ? ("access_denied" as const) : ("unavailable" as const);
  if (expiresAt.getTime() <= Date.now()) return "expired" as const;
  return { sub, sid, expiresAt, checkedAt, protected: status.protected, rights: status.revision };
}

/** Bind verified access to this client revision and the exact group mapping Hub used. */
function fingerprint(revision: string, paths: string[], protectedRecovery: boolean) {
  const { GROUP_MEMBERS, GROUP_TEAMS } = config();
  return createHash("sha256")
    .update(JSON.stringify([revision, protectedRecovery, paths.toSorted(), GROUP_MEMBERS, GROUP_TEAMS]))
    .digest("hex");
}

/** Additional checks on the issuer, audience and nonce verified by Better Auth at callback. */
export function nativeSession(token: string | null | undefined, payload: Record<string, unknown>) {
  try {
    if (!token || decodeProtectedHeader(token).alg !== "RS256") return null;
  } catch {
    return null;
  }
  const parsed = claims.safeParse(payload);
  if (!parsed.success) return null;
  const { auth_time, sid, mg_rev, groups: paths } = parsed.data;
  const now = Date.now();
  const expiresAt = new Date(Math.min(auth_time * 1000, now) + NATIVE_SESSION_MS);
  if (auth_time * 1000 > now + 30_000) return null;
  if (!(expiresAt.getTime() > now)) return "expired" as const;
  return {
    sid,
    expiresAt,
    protected: parsed.data.mg_protected,
    rights: fingerprint(mg_rev, paths, parsed.data.mg_protected),
    paths,
  };
}

/** A transport failure never resets a freshness clock or makes a new sign-in possible. */
export async function nativeStatus(sub: string, rights: string, sid?: string, privileged = false) {
  if (config().IAM_BUNDLED) {
    const status = await bundledStatus(sub, sid);
    if (typeof status === "string") return status;
    return status.revision === rights && (!privileged || status.protected) ? "active" : "changed";
  }
  const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET } = config();
  try {
    const response = await fetch(OIDC_ISSUER + "/native/status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
      body: JSON.stringify({ client_id: OIDC_CLIENT_ID, client_secret: OIDC_CLIENT_SECRET, sub, sid }),
    });
    if (!response.ok) return "unavailable";
    const data: unknown = await response.json();
    if (z.object({ active: z.literal(false) }).safeParse(data).success) return "inactive";
    const status = activeStatus.safeParse(data);
    if (!status.success) return "unavailable";
    if (
      status.data.sub !== sub ||
      fingerprint(status.data.revision, status.data.groups, status.data.protected) !== rights ||
      !roleFromGroups(status.data.groups)
    )
      return "changed";
    return "active";
  } catch {
    return "unavailable";
  }
}

/** Caller holds the user lock. Keep separately reviewed privileges and unrelated service keys. */
export async function revokeNative(tx: Tx, userId: string) {
  await tx
    .update(users)
    .set({
      nativeRights: null,
      role: null,
      roleSource: null,
      roleCheckedAt: new Date(),
      updatedAt: sql`now()`,
    })
    .where(eq(users.id, userId));
  await setUserTeams(tx, userId, []);
  await revokeStaff(tx, [userId]);
}

/**
 * Check outside a transaction. The final access queries always enforce the 15 minute deadline,
 * including on transport errors. A check for another browser or AI app cannot extend this sid.
 */
export async function refreshNative(
  db: DbOrTx,
  person: SQL,
  { sessionId, grant }: { sessionId?: string; grant?: boolean } = {},
) {
  if (!config().iamSessions) return;
  // Never issue a new bundled grant, code or replacement token on a cached decision.
  const immediate = grant && config().IAM_BUNDLED;
  const due = new Date(Date.now() - RECHECK_MS);
  const fields = { id: users.id, sub: users.directoryId, rights: users.nativeRights, role: users.role };
  const [user] = sessionId
    ? await db
        .select({ ...fields, sid: sessions.oidcSid })
        .from(users)
        .innerJoin(sessions, eq(sessions.userId, users.id))
        .where(
          and(
            person,
            assignedStaff(),
            eq(sessions.id, sessionId),
            eq(sessions.nativeRights, users.nativeRights),
            gt(sessions.expiresAt, new Date()),
            immediate ? undefined : or(lt(sessions.nativeCheckedAt, due), lt(users.roleCheckedAt, due)),
          ),
        )
    : await db
        .select({ ...fields, sid: sql<null>`null` })
        .from(users)
        .where(and(person, assignedStaff(), immediate ? undefined : lt(users.roleCheckedAt, due)));
  if (!user?.sub || !user.rights || (sessionId && !user.sid)) return;
  const checkedAt = new Date();
  const status = await nativeStatus(user.sub, user.rights, user.sid ?? undefined, user.role !== "member");
  if (status === "unavailable") return status;

  if (sessionId && status === "inactive") {
    // An inactive sid alone says nothing about other devices and personal grants.
    await db.delete(sessions).where(eq(sessions.id, sessionId));
    return status;
  }
  const rights = user.rights;
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ checkedAt: users.roleCheckedAt })
      .from(users)
      .where(and(eq(users.id, user.id), eq(users.nativeRights, rights), assignedStaff()))
      .for("update");
    if (!current?.checkedAt) return;
    if (status !== "active") {
      if (current.checkedAt <= checkedAt) await revokeNative(tx, user.id);
      return;
    }
    if (current.checkedAt <= checkedAt)
      await tx.update(users).set({ roleCheckedAt: checkedAt }).where(eq(users.id, user.id));
    if (sessionId)
      await tx
        .update(sessions)
        .set({ nativeCheckedAt: checkedAt })
        .where(
          and(
            eq(sessions.id, sessionId),
            eq(sessions.nativeRights, rights),
            lt(sessions.nativeCheckedAt, checkedAt),
          ),
        );
  });
  return status;
}

/** Refresh idle accounts too, so scheduled work can run without an open browser. */
export async function refreshNativeStaff(db: DbOrTx, signal: AbortSignal) {
  const staff = await db
    .select({ id: users.id })
    .from(users)
    .where(and(assignedStaff(), lt(users.roleCheckedAt, new Date(Date.now() - RECHECK_MS))))
    .orderBy(users.roleCheckedAt);
  for (const { id } of staff) {
    if (signal.aborted) return;
    await refreshNative(db, eq(users.id, id));
  }
}
