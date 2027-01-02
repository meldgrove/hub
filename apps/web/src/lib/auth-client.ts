import { createAuthClient } from "better-auth/react";

/**
 * Sign-in and sign-out (server: /api/auth). The only sign-in is single
 * sign-on through the generic OAuth provider "oidc". Better Auth 1.7 serves
 * generic OAuth providers through the standard social sign-in, so no client
 * plugin is needed: `authClient.signIn.social({ provider: "oidc" })`.
 *
 * Import this file on demand (`await import`): few visits need the library.
 */
export const authClient = createAuthClient({ basePath: "/api/auth" });

/** Return to the same page. Never replay a privileged mutation automatically. */
export async function verifyPasskey() {
  const { pathname, search, hash } = window.location;
  await authClient.signIn.social({
    provider: "oidc",
    callbackURL: pathname + search + hash,
    errorCallbackURL: "/sign-in",
    additionalParams: { prompt: "login", max_age: "0" },
  });
}
