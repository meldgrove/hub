import { and, eq, ne, sql } from "drizzle-orm";
import { roleSchema, type Role } from "@hub/shared/roles";
import { config } from "../config";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { logger } from "../logger";
import { jwtClaims } from "./claims";
import { roleFromGroups, teamsFromGroups } from "./groups";
import { browserStillOpen, rosterAccess, requireAuthority, revokeStaff } from "./access";
import { setClaimTeams, setUserTeams, upsertTeam } from "./teams";
import { type bundledSession, nativeSession, nativeStatus } from "./native";

export type SignInTokens = {
  onFailure?: (reason: "expired" | "unavailable") => void;
  idToken?: string | null;
  accessToken?: string | null;
  bundled?: Exclude<Awaited<ReturnType<typeof bundledSession>>, string>;
};

export type SignInGroups = {
  source: "directory" | "sign_in";
  read(
    claims: Record<string, unknown>,
    subject: string,
    tokens: SignInTokens,
  ): Promise<{ paths: string[]; teams?: { id: string; name: string }[] }>;
};

export type SubjectBinding = "this" | "other" | "none";

export async function subjectBinding(userId: string, subject: string): Promise<SubjectBinding> {
  const [existing] = await getDb()
    .select({ directoryId: users.directoryId, disabled: users.staffDisabled })
    .from(users)
    .where(eq(users.id, userId));
  if (!existing || existing.disabled) return "other";
  if (!existing.directoryId) return "none";
  return existing.directoryId === subject ? "this" : "other";
}

/** Better Auth verifies the signature, nonce, expiry and discovered issuer. Pin the configured issuer too. */
export function identityClaims(token: string | null | undefined) {
  const claims = jwtClaims(token);
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: client } = config();
  if (
    !claims ||
    claims.iss !== issuer ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    claims.sub.trim() !== claims.sub ||
    claims.sub.includes("\0") ||
    claims.sub.length > 255
  )
    return null;
  const audiences: unknown[] = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.every((a) => typeof a === "string") || !audiences.includes(client)) return null;
  if ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== client) return null;
  return { subject: claims.sub, claims };
}

/** A sign-in never transfers an existing subject to a different person. */
export async function admit(
  groups: SignInGroups | null,
  userId: string,
  tokens: SignInTokens,
): Promise<Role | null> {
  const identity = identityClaims(tokens.idToken);
  if (!identity) return null;
  const { claims, subject } = identity;
  const bundled = config().IAM_BUNDLED ? tokens.bundled : null;
  if (config().IAM_BUNDLED && bundled?.sub !== subject) return null;
  const checkedAt = bundled?.checkedAt ?? new Date();
  const native = config().IAM_NATIVE ? nativeSession(tokens.idToken, claims) : null;
  if (native === "expired") {
    tokens.onFailure?.(native);
    return null;
  }
  const browser = native ?? bundled;
  let memberOf: string[] = [];
  let keycloakTeams: { id: string; name: string }[] | undefined;
  if (config().IAM_NATIVE) {
    if (!native || !roleFromGroups(native.paths)) return null;
    const status = await nativeStatus(subject, native.rights, native.sid);
    if (status === "unavailable") tokens.onFailure?.("unavailable");
    if (status !== "active") return null;
    memberOf = native.paths;
  } else if (groups) {
    try {
      ({ paths: memberOf, teams: keycloakTeams } = await groups.read(claims, subject, tokens));
    } catch {
      tokens.onFailure?.("unavailable");
      logger.warn({ userId }, "could not read the groups at sign-in");
      return null;
    }
  }
  return getDb().transaction(async (tx) => {
    await requireAuthority(tx);
    const [user] = await tx
      .select()
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          rosterAccess(subject, bundled?.rights),
          browser ? browserStillOpen(subject, browser.sid) : undefined,
        ),
      )
      .for("update");
    if (!user || user.staffDisabled || (user.directoryId && user.directoryId !== subject)) return null;
    if (bundled && user.role && user.role !== "member" && !bundled.protected) return null;
    if (native && user.nativePrivilege && !native.protected) return null;
    if (user.roleCheckedAt && user.roleCheckedAt > checkedAt) return null;
    if (!user.directoryId) {
      const [owner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.directoryId, subject), ne(users.id, userId)));
      if (owner) return null;
    }
    const role = native
      ? (roleSchema.safeParse(user.nativePrivilege ?? "member").data ?? null)
      : groups
        ? roleFromGroups(memberOf)
        : user.roleSource === "local" && user.directoryId === subject
          ? (roleSchema.safeParse(user.role).data ?? null)
          : null;
    if (user.role && (user.role !== role || (browser && browser.rights !== user.nativeRights)))
      await revokeStaff(tx, [userId]);
    await tx
      .update(users)
      .set({
        directoryId: subject,
        role,
        roleSource: role ? (groups?.source ?? "local") : null,
        roleCheckedAt: checkedAt,
        nativeRights: browser?.rights ?? null,
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));
    if (!role) await setUserTeams(tx, userId, []);
    else if (groups?.source === "sign_in") await setClaimTeams(tx, userId, teamsFromGroups(memberOf));
    else if (keycloakTeams) {
      const ids: string[] = [];
      for (const team of keycloakTeams) ids.push(await upsertTeam(tx, team.id, team.name));
      await setUserTeams(tx, userId, ids);
    }
    logger.info({ userId, role: role ?? "none" }, "access checked at sign-in");
    return role;
  });
}
