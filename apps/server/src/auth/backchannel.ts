import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { and, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config";
import { SIGNING_ALGORITHMS } from "../core/signing";
import type { DbOrTx } from "../db/client";
import { nativeLogouts, sessions, users } from "../db/schema";
import { NATIVE_SESSION_MS, revokeNative } from "../directory/native";
import { endedBrowserKey, requireAuthority } from "../directory/access";

/*
 * OpenID Connect Back-Channel Logout 1.0: when someone signs out at the
 * provider (or an admin ends their session there), the provider posts a
 * signed logout token, and the Hub ends the matching sessions at once.
 * https://openid.net/specs/openid-connect-backchannel-1_0.html
 */

const LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

/** A logout token the Hub does not accept. Its message is safe to log; it never contains the token. */
export class LogoutTokenError extends Error {
  override name = "LogoutTokenError";
}

const logoutClaimsSchema = z.object({
  jti: z.string().min(1),
  sub: z.string().min(1).optional(),
  sid: z.string().min(1).optional(),
  events: z.record(z.string(), z.unknown()),
  // A logout token must not contain a nonce (it would pass for an ID token).
  nonce: z.undefined().optional(),
});

const discoverySchema = z.object({ issuer: z.string(), jwks_uri: z.url() });

let providerKeys: { issuer: string; keys: JWTVerifyGetKey } | undefined;

/** The provider's signing keys, from its discovery document (remembered; refreshed when a key is unknown). */
async function signingKeys(issuer: string): Promise<JWTVerifyGetKey> {
  if (providerKeys?.issuer === issuer) return providerKeys.keys;
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
    ...(config().iamSessions && { redirect: "error" as const }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response?.ok) throw new LogoutTokenError("Could not read the provider's discovery document");
  const discovery = discoverySchema.safeParse(await response.json().catch(() => null));
  if (!discovery.success) throw new LogoutTokenError("The provider's discovery document has no signing keys");
  if (discovery.data.issuer !== config().OIDC_ISSUER)
    throw new LogoutTokenError("The provider's discovery issuer does not match");
  if (config().iamSessions && new URL(discovery.data.jwks_uri).origin !== issuer)
    throw new LogoutTokenError("The issuer must host its own signing keys");
  providerKeys = { issuer, keys: createRemoteJWKSet(new URL(discovery.data.jwks_uri)) };
  return providerKeys.keys;
}

/** Checks a logout token's signature and claims; returns whom it signs out. */
export async function verifyLogoutToken(token: string, keys?: JWTVerifyGetKey): Promise<LogoutTarget> {
  const settings = config();
  const issuer = settings.OIDC_ISSUER.replace(/\/+$/, "");
  let payload: unknown;
  try {
    const verified = await jwtVerify(token, keys ?? (await signingKeys(issuer)), {
      issuer: settings.OIDC_ISSUER,
      audience: settings.OIDC_CLIENT_ID,
      requiredClaims: settings.iamSessions ? ["iat", "exp", "jti", "sub"] : ["iat", "jti"],
      ...(settings.iamSessions && { algorithms: SIGNING_ALGORITHMS }),
      ...(settings.IAM_NATIVE && { typ: "logout+jwt" }),
      // jose adds clock tolerance to the age limit. Keep the five-minute ceiling.
      maxTokenAge: settings.IAM_BUNDLED ? 295 : settings.IAM_NATIVE ? "2m" : "10m",
      clockTolerance: settings.iamSessions ? 5 : 60,
    });
    const { typ } = verified.protectedHeader;
    if (settings.IAM_BUNDLED && typ !== undefined && typ !== "JWT" && typ !== "logout+jwt")
      throw new LogoutTokenError("Unexpected ZITADEL logout token type");
    payload = verified.payload;
  } catch (error) {
    if (error instanceof LogoutTokenError) throw error;
    throw new LogoutTokenError("The logout token is not valid");
  }
  const claims = logoutClaimsSchema.safeParse(payload);
  if (!claims.success) throw new LogoutTokenError("The logout token has invalid claims");
  if (!(LOGOUT_EVENT in claims.data.events)) throw new LogoutTokenError("The token is not a logout token");
  const { sub, sid, jti } = claims.data;
  if (!sub && !sid) throw new LogoutTokenError("The logout token names no session and no person");
  if (
    settings.iamSessions &&
    (jti.length > 255 ||
      [sub, sid, jti].some((value) => value?.includes("\0")) ||
      !z.object({}).safeParse(claims.data.events[LOGOUT_EVENT]).success)
  )
    throw new LogoutTokenError("The logout token has invalid claims");
  if (
    settings.IAM_BUNDLED &&
    (!sub ||
      !sid ||
      !/^\d{1,32}$/.test(sub) ||
      !/^\d{1,32}$/.test(sid) ||
      !z.strictObject({}).safeParse(claims.data.events[LOGOUT_EVENT]).success)
  )
    throw new LogoutTokenError("The ZITADEL event must identify one browser and person");
  return { sub: sub ?? null, sid: sid ?? null, ...(settings.iamSessions && { jti }) };
}

type LogoutTarget = { sub: string | null; sid: string | null; jti?: string };

/**
 * Ends the sessions a logout token names: the provider session (`sid`), or
 * every session of the person (`sub`) when it names no session.
 */
export async function endSessions(db: DbOrTx, target: LogoutTarget) {
  if (config().iamSessions)
    return db.transaction(async (tx) => {
      if (!target.jti || !target.sub) throw new LogoutTokenError("Missing logout identifier or subject");
      await requireAuthority(tx);
      await tx.delete(nativeLogouts).where(lt(nativeLogouts.expiresAt, new Date()));
      const [first] = await tx
        .insert(nativeLogouts)
        .values({
          jti: "jti:" + target.jti,
          expiresAt: new Date(Date.now() + 15 * 60_000),
        })
        .onConflictDoNothing()
        .returning();
      if (!first) return 0;
      if (target.sid) {
        await tx
          .insert(nativeLogouts)
          .values({
            jti: endedBrowserKey(target.sub, target.sid),
            expiresAt: new Date(Date.now() + NATIVE_SESSION_MS),
          })
          .onConflictDoNothing();
      }
      const [person] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.directoryId, target.sub))
        .for("update");
      if (!person) return 0;
      if (target.sid) {
        const ended = await tx
          .delete(sessions)
          .where(and(eq(sessions.oidcSid, target.sid), eq(sessions.userId, person.id)))
          .returning({ id: sessions.id });
        return ended.length;
      }
      const ended = await tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, person.id));
      await revokeNative(tx, person.id);
      return ended.length;
    });
  if (target.sid) {
    const ended = await db
      .delete(sessions)
      .where(eq(sessions.oidcSid, target.sid))
      .returning({ id: sessions.id });
    return ended.length;
  }
  const people = await db.select({ id: users.id }).from(users).where(eq(users.directoryId, target.sub!));
  if (people.length === 0) return 0;
  const ended = await db
    .delete(sessions)
    .where(
      inArray(
        sessions.userId,
        people.map((person) => person.id),
      ),
    )
    .returning({ id: sessions.id });
  return ended.length;
}

/** Tests only: forget the remembered signing keys. */
export function resetProviderKeysForTests() {
  providerKeys = undefined;
}
