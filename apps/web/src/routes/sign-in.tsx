import { appIcons } from "@/app-icons";
import { useState } from "react";
import { createRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { LogIn } from "lucide-react";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Button } from "@meldgrove/ui/button";
import { SignInPage as SignInLayout } from "@meldgrove/ui/sign-in-page";
import { Spinner } from "@meldgrove/ui/spinner";
import { authClient } from "@/lib/auth-client";
import { useAuthConfig } from "@/lib/auth-config";
import { apiUrl } from "@/lib/api";
import { defineMessages, useT } from "@/i18n";
import { REPOSITORY_URL } from "@/lib/repository";
import { rootRoute } from "./root";

const messages = defineMessages({
  en: {
    description: "Your day at a glance: meetings, important emails, open tasks and decisions.",
    signInWith: "Sign in with {name}",
    signInSso: "Sign in",
    noAccess: "This account has no access. Ask an admin to check your sign-in and role.",
    failed: "Sign-in failed. Try again.",
    logout: "Signed out of Hub. Sign out of IAM too before leaving this browser.",
  },
  de: {
    description: "Dein Tag auf einen Blick: Termine, wichtige E-Mails, offene Aufgaben und Entscheidungen.",
    signInWith: "Anmelden mit {name}",
    signInSso: "Anmelden",
    noAccess: "Dieses Konto hat keinen Zugriff. Bitte einen Admin, deine Anmeldung und Rolle zu prüfen.",
    failed: "Die Anmeldung ist fehlgeschlagen. Versuche es noch einmal.",
    logout: "Du bist von Hub abgemeldet. Melde dich auch von IAM ab, bevor du den Browser verlässt.",
  },
});

const searchSchema = z.object({
  redirect: z.string().optional().catch(undefined),
  error: z.string().optional().catch(undefined),
});

/** Only same-site paths, never another origin. */
export function safeRedirect(target: string | undefined): string {
  if (!target || !target.startsWith("/") || target.startsWith("/sign-in")) return "/";
  // Browsers read `/\host` and `/<tab>/host` as `//host`: let the URL parser decide the origin.
  const origin = window.location.origin;
  return new URL(target, origin).origin === origin ? target : "/";
}

function SignInPage() {
  const t = useT(messages);
  const config = useAuthConfig();
  const search = signInRoute.useSearch();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const signIn = async () => {
    setPending(true);
    setFailed(false);
    // Better Auth 1.7 serves generic OAuth providers through the social sign-in.
    const result = await authClient.signIn.social({
      provider: "oidc",
      callbackURL: safeRedirect(search.redirect),
      errorCallbackURL: "/sign-in",
    });
    // On success the browser leaves for the identity provider.
    if (result.error) {
      setPending(false);
      setFailed(true);
    }
  };

  return (
    <SignInLayout
      app={{ name: config?.appName || "Hub", icon: appIcons.hub }}
      tagline={t("description")}
      repositoryUrl={REPOSITORY_URL}
    >
      {search.error ? (
        <Alert variant="destructive">
          <AlertDescription>{t(search.error === "logout" ? "logout" : "noAccess")}</AlertDescription>
        </Alert>
      ) : null}
      {failed ? (
        <Alert variant="destructive">
          <AlertDescription>{t("failed")}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="button" onClick={() => void signIn()} disabled={pending}>
        {pending ? <Spinner /> : <LogIn />}
        {config ? t("signInWith", { name: config.providerName }) : t("signInSso")}
      </Button>
    </SignInLayout>
  );
}

export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: searchSchema,
  beforeLoad: async ({ search }) => {
    // Signed in already: go on to the app. A plain request, so a 401 doesn't trigger the sign-out handling.
    const response = await fetch(apiUrl("/me"), {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    }).catch(() => null);
    if (response?.ok) throw redirect({ to: safeRedirect(search.redirect) });
  },
  component: SignInPage,
});
