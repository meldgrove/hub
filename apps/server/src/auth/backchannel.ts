import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config";
import type { DbOrTx } from "../db/client";
import { sessions, users } from "../db/schema";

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
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response?.ok) throw new LogoutTokenError("Could not read the provider's discovery document");
  const discovery = discoverySchema.safeParse(await response.json().catch(() => null));
  if (!discovery.success) throw new LogoutTokenError("The provider's discovery document has no signing keys");
  if (discovery.data.issuer !== config().OIDC_ISSUER)
    throw new LogoutTokenError("The provider's discovery issuer does not match");
  providerKeys = { issuer, keys: createRemoteJWKSet(new URL(discovery.data.jwks_uri)) };
  return providerKeys.keys;
}

/** Checks a logout token's signature and claims; returns whom it signs out. */
export async function verifyLogoutToken(
  token: string,
  keys?: JWTVerifyGetKey,
): Promise<{ sub: string | null; sid: string | null }> {
  const settings = config();
  const issuer = settings.OIDC_ISSUER.replace(/\/+$/, "");
  let payload: unknown;
  try {
    ({ payload } = await jwtVerify(token, keys ?? (await signingKeys(issuer)), {
      issuer: settings.OIDC_ISSUER,
      audience: settings.OIDC_CLIENT_ID,
      requiredClaims: ["iat", "jti"],
      maxTokenAge: "10m",
      clockTolerance: 60,
    }));
  } catch (error) {
    if (error instanceof LogoutTokenError) throw error;
    throw new LogoutTokenError("The logout token is not valid");
  }
  const claims = logoutClaimsSchema.safeParse(payload);
  if (!claims.success) throw new LogoutTokenError("The logout token has invalid claims");
  if (!(LOGOUT_EVENT in claims.data.events)) throw new LogoutTokenError("The token is not a logout token");
  const { sub, sid } = claims.data;
  if (!sub && !sid) throw new LogoutTokenError("The logout token names no session and no person");
  return { sub: sub ?? null, sid: sid ?? null };
}

/**
 * Ends the sessions a logout token names: the provider session (`sid`), or
 * every session of the person (`sub`) when it names no session.
 */
export async function endSessions(db: DbOrTx, target: { sub: string | null; sid: string | null }) {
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
