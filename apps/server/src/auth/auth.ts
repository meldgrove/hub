import { APIError, betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { config } from "../config";
import { getDb } from "../db/client";
import { accounts, authRateLimits, sessions, users, verifications } from "../db/schema";
import { CLIENT_IP_HEADER } from "../http/client-ip";
import { logger } from "../logger";
import { directory, type SignInTokens } from "../directory";
import { identityClaims } from "../directory/sign-in";
import { bundledSession, nativeSession, NATIVE_SESSION_MS } from "../directory/native";
import { encryptSecret } from "../core/crypto";
import { roleFromGroups } from "../directory/groups";

const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 7;

/**
 * Sign-in only through the OpenID Connect provider. Anyone the provider
 * knows may try; a session starts only when the person has a role, which
 * the directory checks at every sign-in.
 */
function createAuth() {
  const settings = config();
  const appUrl = new URL(settings.APP_URL);
  const callbackTokens = new WeakMap<Request, SignInTokens>();
  const rememberTokens = async (tokens: SignInTokens, context: { request?: Request } | null) => {
    const request = context?.request;
    if (
      !request ||
      new URL(request.url).pathname !== "/api/auth/callback/oidc" ||
      !identityClaims(tokens.idToken)
    ) {
      return false;
    }
    callbackTokens.set(request, tokens);
    // Neither access nor identity tokens are needed on the shared IAM account.
    if (settings.iamSessions)
      return { data: { ...tokens, idToken: null, accessToken: null, refreshToken: null } };
  };
  return betterAuth({
    appName: settings.APP_NAME,
    baseURL: settings.APP_URL,
    basePath: "/api/auth",
    secret: settings.AUTH_SECRET,
    trustedOrigins: [settings.APP_URL],
    onAPIError: {
      // Let the app handle unexpected failures before the router can log them.
      throw: true,
      errorURL: new URL("/sign-in", appUrl).toString(),
    },
    // Auth library diagnostics can contain provider responses and query values.
    logger: {
      log: (level) => logger[level]("authentication library reported a problem"),
    },
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        rateLimit: authRateLimits,
      },
    }),
    advanced: {
      database: { generateId: "uuid" },
      cookiePrefix: "hub",
      useSecureCookies: appUrl.protocol === "https:",
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    emailAndPassword: { enabled: false },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (
          context.path === "/sign-in/social" &&
          (context.body?.idToken || (settings.iamSessions && context.body?.scopes))
        ) {
          throw new APIError("BAD_REQUEST", { message: "Sign in through the OpenID Connect provider" });
        }
      }),
    },
    user: {
      validateUserInfo: async ({ user, source }) => {
        if (settings.IAM_NATIVE) {
          const groups = source.oauth?.profile?.groups;
          if (
            !Array.isArray(groups) ||
            !groups.every((g) => typeof g === "string") ||
            !roleFromGroups(groups)
          )
            return { error: "iam_membership_required" };
        }
        if (source.action === "create-user" || !user.id) return;
        const subject = source.oauth?.profile?.sub;
        if (typeof subject !== "string" || !subject) return { error: "oidc_subject_required" };
        // Better Auth calls this before writing the account link or profile.
        const binding = await directory().subjectBinding(user.id, subject);
        if (binding === "other") return { error: "oidc_subject_mismatch" };
        // A pre-synced subject may link on first use. Matching email alone never proves ownership.
        if (binding === "none" && source.action === "link-account") return { error: "oidc_subject_required" };
      },
    },
    session: {
      expiresIn: settings.iamSessions ? NATIVE_SESSION_MS / 1000 : SESSION_LIFETIME_SECONDS,
      // The provider's session ID, so a back-channel logout ends this session.
      additionalFields: {
        oidcSid: { type: "string", required: false, input: false },
        nativeRights: { type: "string", required: false, input: false, returned: false },
        nativeCheckedAt: { type: "date", required: false, input: false, returned: false },
        nativeLogoutHint: { type: "string", required: false, input: false, returned: false },
      },
      // Claim-based roles can only be refreshed by signing in again.
      disableSessionRefresh: !directory().sync,
      updateAge: 60 * 60 * 24,
      // Protected routes check the current session and role in the database.
      cookieCache: { enabled: !settings.iamSessions, maxAge: 60 },
    },
    account: {
      // Keycloak may know the exact subject before its first sign-in. The validator above checks it.
      accountLinking: {
        enabled: true,
        trustedProviders: ["oidc"],
        allowDifferentEmails: false,
        requireLocalEmailVerified: false,
        updateUserInfoOnLink: true,
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      // Starting a sign-in only redirects to the provider (no passwords here).
      // The default of 3 per 10 seconds would lock out an office whose people
      // share one public address and sign in at nine.
      customRules: { "/sign-in/social": { window: 60, max: 60 } },
    },
    plugins: [
      genericOAuth({
        config: [
          {
            providerId: "oidc",
            discoveryUrl: `${settings.OIDC_ISSUER.replace(/\/+$/, "")}/.well-known/openid-configuration`,
            requireIdTokenVerification: true,
            clientId: settings.OIDC_CLIENT_ID,
            clientSecret: settings.OIDC_CLIENT_SECRET,
            ...(settings.iamSessions && {
              authentication: settings.IAM_BUNDLED ? ("basic" as const) : ("post" as const),
              discoveryHeaders: { accept: "application/json" },
            }),
            scopes: settings.OIDC_SCOPES.split(/\s+/).filter(Boolean),
            pkce: settings.OIDC_PKCE,
            // Anyone may sign in; the session hook below checks the role.
            disableImplicitSignUp: false,
            // Name and picture follow the provider at every sign-in.
            overrideUserInfo: true,
          },
        ],
      }),
    ],
    databaseHooks: {
      account: {
        // The before hooks see the current exchange, even when the database
        // keeps a token omitted from the new exchange.
        create: { before: rememberTokens },
        update: { before: rememberTokens },
      },
      session: {
        create: {
          // Every sign-in requires a role from the configured source.
          before: async (session, context) => {
            const tokens = context?.request && callbackTokens.get(context.request);
            if (!tokens) return false;
            const checkedAt = new Date();
            const identity = identityClaims(tokens.idToken);
            if (!identity) return false;
            const bundled = settings.IAM_BUNDLED
              ? await bundledSession(tokens.idToken, identity.claims)
              : null;
            if (typeof bundled === "string") throw new APIError("FORBIDDEN", { code: bundled });
            if (settings.IAM_BUNDLED && !bundled) return false;
            let failure = "access_denied";
            const role = await directory().admit(session.userId, {
              ...tokens,
              bundled,
              onFailure: (reason) => {
                failure = reason;
              },
            });
            if (!role) throw new APIError("FORBIDDEN", { code: failure });
            if (settings.iamSessions) {
              const native = bundled ?? nativeSession(tokens.idToken, identity.claims);
              if (native === "expired") throw new APIError("FORBIDDEN", { code: native });
              if (!native || !tokens.idToken) return false;
              return {
                data: {
                  ...session,
                  oidcSid: native.sid,
                  expiresAt: native.expiresAt,
                  nativeRights: native.rights,
                  nativeCheckedAt: checkedAt,
                  nativeLogoutHint: encryptSecret(tokens.idToken),
                },
              };
            }
            const sid = identity.claims.sid;
            return {
              data: {
                ...session,
                oidcSid: typeof sid === "string" && sid ? sid : null,
                nativeLogoutHint: tokens.idToken ? encryptSecret(tokens.idToken) : null,
              },
            };
          },
          after: async (session) => {
            await getDb()
              .update(users)
              .set({ lastSignInAt: sql`now()` })
              .where(eq(users.id, session.userId))
              .catch((error: unknown) => logger.warn({ err: error }, "could not record the sign-in time"));
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

// Better Auth discovers the issuer only at initialization. Recheck on a new
// sign-in after ten seconds, even if discovery previously found no provider.
// Ordinary session checks and callbacks share the existing instance.
let refreshAfter = 0;
export function auth(startingSignIn = false): Auth {
  if (!instance || (startingSignIn && Date.now() >= refreshAfter)) {
    instance = createAuth();
    refreshAfter = Date.now() + 10_000;
  }
  return instance;
}
