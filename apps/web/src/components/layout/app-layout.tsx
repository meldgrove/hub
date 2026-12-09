import { Link, Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { LayoutDashboard } from "lucide-react";
import { hasRole } from "@hub/shared/roles";
import type { PeopleList } from "@hub/shared/api/users";
import { AppFrame, type FrameLink, type NavGroup, type SearchResult } from "@/ui/components/app-frame";
import { useMe } from "@/hooks/use-me";
import { useTheme } from "@/lib/theme";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useAuthConfig } from "@/lib/auth-config";
import { queryClient } from "@/lib/query";
import { browserLocale, browserTimeZone, useT } from "@/i18n";
import { breadcrumbsFor, NAVIGATION, navMessages } from "@/app/navigation";
import { useRoleLabel } from "@/lib/labels";
import { messages as settingsMessages } from "@/modules/profile/messages";
import { useUpdateMe } from "@/modules/profile/api";

const DEFAULT_APP_NAME = "Hub";

/** TanStack Router's link for the frame: every other prop goes on to the <a>. */
// `exact`: otherwise TanStack marks every link the address starts with as the current page
// (breadcrumb parents, the sidebar's sections).
const AppLink: FrameLink = ({ href, ...props }) => (
  <Link to={href} activeOptions={{ exact: true }} {...props} />
);

/**
 * On the first visit (no time zone yet), takes the browser's time zone and
 * language; My settings changes both later.
 */
function useFirstVisitDefaults() {
  const me = useMe();
  const update = useUpdateMe();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || me.timeZone !== null) return;
    const timeZone = browserTimeZone();
    if (!timeZone) return;
    done.current = true;
    update.mutate({ timeZone, locale: browserLocale() });
  }, [me.timeZone, update]);
}

/** The signed-in application frame with the Hub's navigation. */
export function AppLayout() {
  const me = useMe();
  const t = useT(navMessages);
  const ts = useT(settingsMessages);
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const roleLabel = useRoleLabel();
  const { theme, setTheme } = useTheme();
  const appName = useAuthConfig()?.appName || DEFAULT_APP_NAME;
  useFirstVisitDefaults();
  useEffect(() => {
    document.title = appName;
  }, [appName]);

  const nav: NavGroup[] = NAVIGATION.filter((group) => hasRole(me.role, group.role)).map((group) => ({
    label: t(group.key),
    items: group.items
      .filter((item) => !item.role || hasRole(me.role, item.role))
      .map((item) => ({ label: t(item.key), href: item.to, shortcut: item.shortcut })),
  }));
  const breadcrumbs =
    pathname === "/settings"
      ? [{ label: ts("title") }]
      : breadcrumbsFor(
          pathname,
          nav.flatMap((group) => group.items),
        );

  // Search finds people by name, email or team.
  const findPeople = async (query: string, signal: AbortSignal): Promise<SearchResult[]> => {
    const { items } = await api.get<PeopleList>("/people", { q: query }, signal);
    return items.slice(0, 8).map((person) => ({
      href: `/people?${new URLSearchParams({ q: person.email })}`,
      title: person.name || person.email,
      reference: person.email,
      kind: person.teams.map((team) => team.name).join(", ") || t("people"),
    }));
  };

  const signOut = async () => {
    await authClient.signOut();
    queryClient.clear();
    window.location.assign("/sign-in");
  };

  return (
    <AppFrame
      app={{ name: appName, icon: <LayoutDashboard /> }}
      nav={nav}
      pathname={pathname}
      link={AppLink}
      navigate={(href) => void router.navigate({ to: href })}
      user={{ name: me.name || me.email, email: me.email, detail: roleLabel(me.role), image: me.image }}
      theme={theme}
      onThemeChange={setTheme}
      settingsHref="/settings"
      onSignOut={() => void signOut()}
      breadcrumbs={breadcrumbs}
      search={{
        find: findPeople,
        allResultsHref: (q) => `/people?${new URLSearchParams({ q })}`,
      }}
    >
      <Outlet />
    </AppFrame>
  );
}
