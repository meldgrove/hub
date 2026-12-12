import { useState } from "react";
import { createRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { LayoutDashboard, LogIn } from "lucide-react";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import { SignInPage as SignInLayout } from "@/ui/components/sign-in-page";
import { Spinner } from "@/ui/components/spinner";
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
    noAccess: "This account has no access. Ask your IT team to add you to the Hub's group.",
    emailUnverified:
      "Your email address is not verified at the sign-in provider. Verify it there, or ask your IT team to mark it as verified.",
    failed: "Sign-in failed. Try again.",
  },
  de: {
    description: "Dein Tag auf einen Blick: Termine, wichtige E-Mails, offene Aufgaben und Entscheidungen.",
    signInWith: "Anmelden mit {name}",
    signInSso: "Anmelden",
    noAccess: "Dieses Konto hat keinen Zugriff. Bitte dein IT-Team, dich zur Gruppe des Hubs hinzuzufügen.",
    emailUnverified:
      "Deine E-Mail-Adresse ist beim Anmeldedienst nicht bestätigt. Bestätige sie dort oder bitte dein IT-Team, sie als bestätigt zu markieren.",
    failed: "Die Anmeldung ist fehlgeschlagen. Versuche es noch einmal.",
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
      app={{ name: config?.appName || "Hub", icon: <LayoutDashboard /> }}
      tagline={t("description")}
      repositoryUrl={REPOSITORY_URL}
    >
      {search.error ? (
        <Alert variant="destructive">
          <AlertDescription>
            {search.error === "oidc_email_unverified" ? t("emailUnverified") : t("noAccess")}
          </AlertDescription>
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
