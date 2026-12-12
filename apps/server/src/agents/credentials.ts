import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { localeSchema } from "@hub/shared/locale";
import { roleSchema } from "@hub/shared/roles";
import { config } from "../config";
import type { DbOrTx } from "../db/client";
import { credentials, oauthClients, oauthGrants, users } from "../db/schema";
import { directory } from "../directory";
import { AppError } from "../http/errors";
import type { AgentPrincipal } from "./principal";

/**
 * Credentials of AI apps and bots. Only SHA-256 hashes are stored; a token
 * is shown once, to the app or admin that receives it. Prefixes tell the
 * kinds apart:
 *   hub_at_   access token of a connected app (OAuth)
 *   hub_rt_   refresh token of a connected app (OAuth)
 *   hub_svc_  service token of a bot (knowledge API, `service-tokens.ts`)
 */
export const CREDENTIAL_PREFIXES = {
  oauth_access: "hub_at_",
  oauth_refresh: "hub_rt_",
  service: "hub_svc_",
} as const;
export type CredentialKind = keyof typeof CREDENTIAL_PREFIXES;

/** The token of `Authorization: Bearer <token>`, or null. */
export function bearerToken(headers: Headers): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(headers.get("authorization") ?? "");
  return match ? match[1]! : null;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time comparison of two hex hashes. */
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function newSecret(kind: CredentialKind): string {
  return `${CREDENTIAL_PREFIXES[kind]}${randomBytes(32).toString("base64url")}`;
}

/** The first characters shown in lists, e.g. "hub_at_Ab3d…" or "hub_svc_Ab3d…". */
export function displayPrefix(secret: string): string {
  return `${secret.slice(0, secret.indexOf("_", 4) + 5)}…`;
}

/** Stores a new credential and returns its secret (shown once). */
export async function issueCredential(
  db: DbOrTx,
  input: {
    kind: CredentialKind;
    name: string;
    userId: string | null;
    grantId?: string | null;
    createdById?: string | null;
    expiresAt: Date | null;
  },
): Promise<{ id: string; secret: string }> {
  const secret = newSecret(input.kind);
  const [row] = await db
    .insert(credentials)
    .values({
      kind: input.kind,
      name: input.name,
      tokenHash: hashToken(secret),
      prefix: displayPrefix(secret),
      userId: input.userId,
      grantId: input.grantId ?? null,
      createdById: input.createdById ?? null,
      expiresAt: input.expiresAt,
    })
    .returning({ id: credentials.id });
  return { id: row!.id, secret };
}

/** How often the last use of a token is written at most. */
export const LAST_USED_RESOLUTION_MS = 60_000;

/**
 * Whether a person's connected apps may act for them: only while the
 * person has a role, and, where roles come from the sign-in (DIRECTORY=oidc),
 * only as long as a session could rely on the role of their last sign-in.
 * So apps stop when the directory takes the role away, or some days after
 * the provider stops letting the person in.
 */
export function agentAccess(
  person: { role: string | null; roleCheckedAt: Date | null },
  now = new Date(),
): "allowed" | "no_access" | "sign_in_needed" {
  if (!roleSchema.safeParse(person.role).success) return "no_access";
  const maxAge = directory().roleMaxAgeSeconds;
  if (maxAge === null) return "allowed";
  if (!person.roleCheckedAt || now.getTime() - person.roleCheckedAt.getTime() > maxAge * 1000) {
    return "sign_in_needed";
  }
  return "allowed";
}

/** The 401 for an app whose person has to sign in again. */
export function signInNeeded() {
  const { APP_NAME } = config();
  return new AppError(
    401,
    "sign_in_needed",
    `Sign in to ${APP_NAME} again: connected apps work only while your last sign-in is recent.`,
  );
}

/**
 * The connected app and person of an access token
 * (`Authorization: Bearer hub_at_…`), or null when the token is unknown,
 * expired, revoked, its app was disconnected, or its person has no role.
 * Throws `signInNeeded()` when its person has to sign in again
 * (`agentAccess`). Refresh tokens are not accepted here.
 */
export async function resolveBearer(db: DbOrTx, token: string): Promise<AgentPrincipal | null> {
  if (!token.startsWith(CREDENTIAL_PREFIXES.oauth_access) || token.length > 200) return null;
  const now = new Date();
  const [row] = await db
    .select({
      id: credentials.id,
      lastUsedAt: credentials.lastUsedAt,
      grantId: credentials.grantId,
      user: {
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        roleCheckedAt: users.roleCheckedAt,
        image: users.image,
        locale: users.locale,
        timeZone: users.timeZone,
      },
      clientName: oauthClients.name,
      crmBinding: oauthGrants.crmBinding,
      grantRevokedAt: oauthGrants.revokedAt,
    })
    .from(credentials)
    .innerJoin(users, eq(users.id, credentials.userId))
    .innerJoin(oauthGrants, eq(oauthGrants.id, credentials.grantId))
    .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
    .where(
      and(
        eq(credentials.tokenHash, hashToken(token)),
        eq(credentials.kind, "oauth_access"),
        isNull(credentials.revokedAt),
        or(isNull(credentials.expiresAt), gt(credentials.expiresAt, now)),
      ),
    );
  if (!row || row.grantRevokedAt || !row.grantId) return null;
  const access = agentAccess(row.user, now);
  if (access === "no_access") return null;
  if (access === "sign_in_needed") throw signInNeeded();
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await db.update(credentials).set({ lastUsedAt: now }).where(eq(credentials.id, row.id));
    await db.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, row.grantId));
  }
  return {
    kind: "agent",
    credentialId: row.id,
    grantId: row.grantId,
    clientName: row.clientName,
    crmBinding: row.crmBinding,
    user: {
      kind: "user",
      id: row.user.id,
      email: row.user.email,
      name: row.user.name,
      role: roleSchema.parse(row.user.role),
      image: row.user.image,
      locale: localeSchema.safeParse(row.user.locale).data ?? "en",
      timeZone: row.user.timeZone,
    },
  };
}

/** Removes tokens of connected apps that expired more than a week ago. */
export async function pruneExpiredCredentials(db: DbOrTx) {
  await db
    .delete(credentials)
    .where(
      and(lt(credentials.expiresAt, sql`now() - interval '7 days'`), sql`${credentials.kind} like 'oauth_%'`),
    );
}
