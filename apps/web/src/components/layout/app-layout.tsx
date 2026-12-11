import { Link, Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { LayoutDashboard } from "lucide-react";
import { isExternalPath, type SearchResults } from "@hub/shared/api/search";
import type { PeopleList } from "@hub/shared/api/users";
import { AppFrame, type FrameLink, type NavGroup, type SearchResult } from "@/ui/components/app-frame";
import { useMe } from "@/hooks/use-me";
import { useTheme } from "@/lib/theme";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { useAuthConfig } from "@/lib/auth-config";
import { queryClient } from "@/lib/query";
import { browserLocale, browserTimeZone, useLocale, useT } from "@/i18n";
import { useModules } from "@/app/modules";
import { breadcrumbsFor, navigationFor, navMessages } from "@/app/navigation";
import { PageCrumbsContext, type PageCrumbs } from "@/app/page-crumbs";
import { useRoleLabel } from "@/lib/labels";
import { useUpdateMe } from "@/hooks/use-update-me";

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
  const locale = useLocale();
  const modules = useModules();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const roleLabel = useRoleLabel();
  const { theme, setTheme } = useTheme();
  const appName = useAuthConfig()?.appName || DEFAULT_APP_NAME;
  useFirstVisitDefaults();
  useEffect(() => {
    document.title = appName;
  }, [appName]);

  const nav: NavGroup[] = navigationFor(modules, me.role, locale);
  // Steps a page names below its sidebar item (`usePageCrumbs`), e.g. a Handbook page's space.
  const [pageCrumbs, setPageCrumbs] = useState<PageCrumbs | null>(null);
  const breadcrumbs =
    pathname === "/settings"
      ? [{ label: t("settings") }]
      : breadcrumbsFor(
          pathname,
          nav.flatMap((group) => group.items),
          pageCrumbs?.pathname === pathname ? pageCrumbs.crumbs : [],
        );

  // Search finds documents of the index (Logbook entries, Handbook pages,
  // projects and tasks; by words and by meaning), then people by name, email
  // or team; a person opens an email to them.
  const find = async (query: string, signal: AbortSignal): Promise<SearchResult[]> => {
    const [documents, people] = await Promise.all([
      api
        .get<SearchResults>("/search", { q: query, limit: 6 }, signal)
        .then((results) => results.items)
        // People still show when the index cannot answer.
        .catch((error: unknown) => {
          if (signal.aborted) throw error;
          return [];
        }),
      api.get<PeopleList>("/people", { q: query }, signal).then((list) => list.items),
    ]);
    return [
      ...documents.map((hit) => ({
        href: hit.path,
        title: hit.title,
        reference: hit.ref ?? undefined,
        kind: modules.find((module) => module.id === hit.source)?.name?.[locale] ?? hit.source,
      })),
      ...people.slice(0, documents.length > 0 ? 4 : 8).map((person) => ({
        href: `mailto:${person.email}`,
        title: person.name || person.email,
        kind: person.teams.map((team) => team.name).join(", ") || t("people"),
      })),
    ];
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
      navigate={(href) => {
        // A document from outside the Hub (search) opens its original; a person, an email to them.
        if (isExternalPath(href)) window.open(href, "_blank", "noopener,noreferrer");
        else if (href.startsWith("mailto:")) window.location.assign(href);
        else void router.navigate({ to: href });
      }}
      user={{ name: me.name || me.email, email: me.email, detail: roleLabel(me.role), image: me.image }}
      theme={theme}
      onThemeChange={setTheme}
      settingsHref="/settings"
      onSignOut={() => void signOut()}
      breadcrumbs={breadcrumbs}
      search={{
        find,
        allResultsHref: (q) => `/search?${new URLSearchParams({ q })}`,
      }}
    >
      <PageCrumbsContext.Provider value={setPageCrumbs}>
        <Outlet />
      </PageCrumbsContext.Provider>
    </AppFrame>
  );
}
