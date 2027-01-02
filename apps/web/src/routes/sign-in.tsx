import { createRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { signingOut } from "@/lib/query";
import { apiUrl } from "@/lib/api";
import { code, lazyComponent } from "@/lib/lazy";
import { rootRoute } from "./root";

const SignInPage = lazyComponent(() => import("./sign-in-page"), "SignInPage");

const searchSchema = z.object({
  redirect: z.string().optional().catch(undefined),
  error: z.string().optional().catch(undefined),
  checked: z.boolean().optional().catch(undefined),
});

/** Only same-site paths, never another origin. */
export function safeRedirect(target: string | undefined): string {
  if (!target?.startsWith("/") || target.startsWith("//") || target.includes("\\")) return "/";
  const resolved = URL.parse(target, window.location.origin);
  if (
    !resolved ||
    resolved.origin !== window.location.origin ||
    resolved.pathname.startsWith("/sign-in") ||
    resolved.pathname.startsWith("//")
  )
    return "/";
  return target;
}

/** Display only known messages. A failed callback alone says nothing about access. */
export function signInIssue(error?: string) {
  if (
    !error ||
    ["login_required", "interaction_required", "account_selection_required", "consent_required"].includes(
      error,
    )
  )
    return null;
  if (error === "logout") return "logout";
  if (["state_not_found", "state_mismatch", "state_invalid", "expired"].includes(error)) return "expired";
  if (
    [
      "temporarily_unavailable",
      "server_error",
      "oauth_provider_not_found",
      "internal_server_error",
      "unavailable",
    ].includes(error)
  )
    return "unavailable";
  if (error === "access_denied" || error === "iam_membership_required") return "noAccess";
  return "failed";
}

export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: searchSchema,
  beforeLoad: async ({ search, preload }) => {
    // Signed in already: go on to the app. A plain request, so a 401 doesn't trigger the sign-out handling.
    const response = await fetch(apiUrl("/me"), {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    }).catch(() => null);
    if (response?.ok) throw redirect({ href: safeRedirect(search.redirect), replace: true });
    if (preload || signingOut || !search.redirect || search.error) return;
    // A protected page sent us here. Return through this guard once, even
    // when the browser refuses the new session cookie. Never retry a callback.
    if (search.checked || response?.status !== 401) return;
    const target = safeRedirect(search.redirect);
    const callbackURL = "/sign-in?" + new URLSearchParams({ redirect: target, checked: "true" });
    const result = await import("@/lib/auth-client")
      .then(({ authClient }) =>
        authClient.signIn.social({
          provider: "oidc",
          callbackURL,
          errorCallbackURL: callbackURL,
          disableRedirect: true,
          additionalParams: { prompt: "none" },
        }),
      )
      .catch(() => null);
    if (result?.data?.url) throw redirect({ href: result.data.url, replace: true, reloadDocument: true });
    throw redirect({ to: "/sign-in", search: { redirect: target, error: "unavailable" }, replace: true });
  },
  loader: code(SignInPage),
  component: function SignInRoute() {
    return <SignInPage search={signInRoute.useSearch()} />;
  },
});
