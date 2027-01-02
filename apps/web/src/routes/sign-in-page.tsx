import { appIcons } from "@/app-icons";
import { useState } from "react";
import { LogIn } from "lucide-react";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Button } from "@meldgrove/ui/button";
import { SignInPage as SignInLayout } from "@meldgrove/ui/sign-in-page";
import { Spinner } from "@meldgrove/ui/spinner";
import { authClient } from "@/lib/auth-client";
import { useAuthConfig } from "@/lib/auth-config";
import { defineMessages, useT } from "@/i18n";
import { REPOSITORY_URL } from "@/lib/repository";
import { safeRedirect, signInIssue } from "./sign-in";

const messages = defineMessages({
  en: {
    description: "Your day at a glance: meetings, important emails, open tasks and decisions.",
    signInWith: "Sign in with {name}",
    signInSso: "Sign in",
    noAccess: "This account has no access. Ask an admin to check your sign-in and role.",
    failed: "Sign-in failed. Try again.",
    unavailable: "The sign-in service is temporarily unavailable. Try again in a moment.",
    expired: "This sign-in attempt expired or is no longer valid. Start again.",
    retry: "Try again",
    logout: "Signed out of Hub. Sign out at the sign-in provider too before leaving this browser.",
  },
  de: {
    description: "Dein Tag auf einen Blick: Termine, wichtige E-Mails, offene Aufgaben und Entscheidungen.",
    signInWith: "Anmelden mit {name}",
    signInSso: "Anmelden",
    noAccess: "Dieses Konto hat keinen Zugriff. Bitte einen Admin, deine Anmeldung und Rolle zu prüfen.",
    failed: "Die Anmeldung ist fehlgeschlagen. Versuche es noch einmal.",
    unavailable: "Der Anmeldedienst ist vorübergehend nicht erreichbar. Versuche es gleich noch einmal.",
    expired: "Dieser Anmeldeversuch ist abgelaufen oder ungültig. Starte die Anmeldung erneut.",
    retry: "Erneut versuchen",
    logout:
      "Du bist von Hub abgemeldet. Melde dich auch beim Anmeldedienst ab, bevor du den Browser verlässt.",
  },
});

export function SignInPage({ search }: { search: { redirect?: string; error?: string } }) {
  const t = useT(messages);
  const config = useAuthConfig();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const issue = failed ? "unavailable" : signInIssue(search.error);

  const signIn = async () => {
    setPending(true);
    try {
      const result = await authClient.signIn.social({
        provider: "oidc",
        callbackURL: safeRedirect(search.redirect),
        errorCallbackURL: "/sign-in",
      });
      if (!result.error) return; // The browser is leaving for the provider.
    } catch {
      // A network failure has no response. Keep the retry button usable.
    }
    setPending(false);
    setFailed(true);
  };

  return (
    <SignInLayout
      app={{ name: config?.appName || "Hub", icon: appIcons.hub }}
      tagline={t("description")}
      repositoryUrl={REPOSITORY_URL}
    >
      {issue ? (
        <Alert variant="destructive">
          <AlertDescription>{t(issue)}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="button" onClick={() => void signIn()} disabled={pending}>
        {pending ? <Spinner /> : <LogIn />}
        {issue && issue !== "noAccess" && issue !== "logout"
          ? t("retry")
          : config
            ? t("signInWith", { name: config.providerName })
            : t("signInSso")}
      </Button>
    </SignInLayout>
  );
}
