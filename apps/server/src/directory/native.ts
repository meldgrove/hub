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
  if (auth_time * 1000 > now + 30_000 || !(expiresAt.getTime() > now)) return null;
  return {
    sid,
    expiresAt,
    protected: parsed.data.mg_protected,
    rights: fingerprint(mg_rev, paths, parsed.data.mg_protected),
    paths,
  };
}

/** A transport failure never resets a freshness clock or makes a new sign-in possible. */
export async function nativeStatus(sub: string, rights: string, sid?: string) {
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
export async function refreshNative(db: DbOrTx, person: SQL, sessionId?: string) {
  if (!config().IAM_NATIVE) return;
  const due = new Date(Date.now() - RECHECK_MS);
  const fields = { id: users.id, sub: users.directoryId, rights: users.nativeRights };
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
            or(lt(sessions.nativeCheckedAt, due), lt(users.roleCheckedAt, due)),
          ),
        )
    : await db
        .select({ ...fields, sid: sql<null>`null` })
        .from(users)
        .where(and(person, assignedStaff(), lt(users.roleCheckedAt, due)));
  if (!user?.sub || !user.rights || (sessionId && !user.sid)) return;
  const checkedAt = new Date();
  const status = await nativeStatus(user.sub, user.rights, user.sid ?? undefined);
  if (status === "unavailable") return;

  if (sessionId && status === "inactive") {
    // An inactive sid alone says nothing about other devices and personal grants.
    await db.delete(sessions).where(eq(sessions.id, sessionId));
    return;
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
