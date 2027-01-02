import { appIcons } from "@/app-icons";
import { useApplications } from "@/hooks/use-switcher";
import type { QueryClient } from "@tanstack/react-query";
import { Link, Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Search, ShieldCheck, X } from "lucide-react";
import { hasRole } from "@hub/shared/roles";
import { isExternalPath, type SearchResults } from "@hub/shared/api/search";
import type { PeopleList } from "@hub/shared/api/users";
import { AppFrame, type FrameLink, type NavGroup, type SearchResult } from "@meldgrove/ui/app-frame";
import { LoadingState } from "@meldgrove/ui/states";
import { Button, buttonVariants } from "@meldgrove/ui/button";
import { cn } from "@meldgrove/ui/utils";
import { meQuery, useMe } from "@/hooks/use-me";
import { useTheme } from "@/lib/theme";
import { api } from "@/lib/api";
import { lazyComponent, loadCode } from "@/lib/lazy";
import { endSession, finishSignOut } from "@/lib/session";
import { useAuthConfig } from "@/lib/auth-config";
import { clearForSignOut } from "@/lib/query";
import { browserLocale, browserTimeZone, useLocale, useT } from "@/i18n";
import { useModules } from "@/app/modules";
import { adminNavigationFor, breadcrumbsFor, navigationFor, navMessages } from "@/app/navigation";
import { clearCalmMode, useCalmSession } from "@/app/calm-mode";
import { HeaderActions } from "./header-actions";
import { PageCrumbsContext, type PageCrumbs } from "@/app/page-crumbs";
import { askToLeave } from "@/app/unsaved-input";
import { useRoleLabel } from "@/lib/labels";
import { useUpdateMe } from "@/hooks/use-update-me";

const DEFAULT_APP_NAME = "Hub";

const Updates = lazyComponent(() => import("./updates"), "Updates");
const UpdateButton = lazyComponent(() => import("./updates"), "UpdateButton");

/** Loads the code of the frame that only some people need: updates, for superadmins. */
export async function loadFrame({ context }: { context: { queryClient: QueryClient } }) {
  const me = await context.queryClient.ensureQueryData(meQuery);
  if (hasRole(me.role, "superadmin")) await loadCode([Updates, UpdateButton]);
}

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

/** The Hub's page someone last saw, for the way back from the administration. */
let lastHubPage: { pathname: string; search: Record<string, unknown> } = { pathname: "/", search: {} };

/** The signed-in Hub, with administration links in the header and user menu for admins. */
export function AppLayout() {
  return <HubFrame area="hub" />;
}

/** The administration: its own sidebar and two ways back to the Hub in the header. */
export function AdminLayout() {
  return <HubFrame area="admin" />;
}

/** The frame of both areas; they share the search, the user menu and the breadcrumbs. */
function HubFrame({ area }: { area: "hub" | "admin" }) {
  const me = useMe();
  const applications = useApplications();
  const t = useT(navMessages);
  const locale = useLocale();
  const modules = useModules();
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // The page on screen: `location` is already the next one while it loads, e.g. `/admin`.
  const shown = useRouterState({ select: (state) => state.resolvedLocation });
  const [session] = useCalmSession();
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (openOn && (!session || openOn !== pathname)) setOpenOn(null);
  const roleLabel = useRoleLabel();
  const { theme, setTheme } = useTheme();
  const appName = useAuthConfig()?.appName || DEFAULT_APP_NAME;
  useFirstVisitDefaults();
  const title = area === "admin" ? `${t("admin")} · ${appName}` : appName;
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    if (area === "hub" && shown) lastHubPage = { pathname: shown.pathname, search: shown.search };
  }, [area, shown]);

  const nav: NavGroup[] =
    area === "admin" ? adminNavigationFor(modules, me.role, locale) : navigationFor(modules, me.role, locale);
  // Steps a page names below its sidebar item (`usePageCrumbs`), e.g. a Handbook page's space.
  const [pageCrumbs, setPageCrumbs] = useState<PageCrumbs | null>(null);
  const breadcrumbs =
    area === "hub" && pathname === "/settings"
      ? [{ label: t("settings") }]
      : breadcrumbsFor(
          pathname,
          nav.flatMap((group) => group.items),
          pageCrumbs?.pathname === pathname ? pageCrumbs.crumbs : [],
        );

  // Search finds documents of the index (Logbook entries, Handbook pages,
  // meeting logs; by words and by meaning), then people by name, email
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
    const data = await endSession();
    clearCalmMode();
    clearForSignOut();
    finishSignOut(data);
  };

  const adminHref = area === "hub" && hasRole(me.role, "admin") ? "/admin" : undefined;
  const headerEnd =
    area === "admin" ? (
      <HeaderLink label={t("closeAdmin")} to={lastHubPage.pathname} search={lastHubPage.search}>
        <X />
      </HeaderLink>
    ) : adminHref ? (
      <HeaderLink label={t("openAdmin")} to={adminHref}>
        <ShieldCheck />
      </HeaderLink>
    ) : undefined;

  const frame = (
    <AppFrame
      sidebarOpen={session ? openOn === pathname : undefined}
      onSidebarOpenChange={
        session
          ? (open) => {
              setOpenOn(open ? pathname : null);
              // The shared frame writes its cookie after this callback even when controlled.
              // Opening the sidebar for a moment must not change the usual layout on reload.
              const cookie = document.cookie.split("; ").find((part) => part.startsWith("sidebar_state="));
              queueMicrotask(() => {
                document.cookie = cookie
                  ? cookie + "; path=/; max-age=604800"
                  : "sidebar_state=; path=/; max-age=0";
              });
            }
          : undefined
      }
      applications={applications}
      app={{ name: DEFAULT_APP_NAME, icon: appIcons.hub, href: area === "admin" ? "/admin" : "/" }}
      nav={nav}
      pathname={pathname}
      link={area === "admin" ? AdminLink : AppLink}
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
      adminMenuHref={adminHref}
      onSignOut={() => askToLeave(() => void signOut())}
      breadcrumbs={area === "admin" ? [{ label: appName, href: "/" }, ...breadcrumbs] : breadcrumbs}
      headerEnd={
        <>
          {session && (
            <HeaderLink label={t("search")} to="/search">
              <Search />
            </HeaderLink>
          )}
          <HeaderActions />
          {hasRole(me.role, "superadmin") && <UpdateButton />}
          {headerEnd}
        </>
      }
      search={{
        find,
        allResultsHref: (q) => `/search?${new URLSearchParams({ q })}`,
      }}
    >
      <PageCrumbsContext.Provider value={setPageCrumbs}>
        {session?.intention.trim() && (
          <p className="mx-auto max-w-4xl break-words px-5 pt-4 text-sm text-muted-foreground sm:px-8">
            {session.intention}
          </p>
        )}
        <Outlet />
      </PageCrumbsContext.Provider>
    </AppFrame>
  );
  return hasRole(me.role, "superadmin") ? (
    <Suspense fallback={<LoadingState />}>
      <Updates appName={appName} personId={me.id}>
        {frame}
      </Updates>
    </Suspense>
  ) : (
    frame
  );
}

// The administration's home is /admin. Its root breadcrumb leads back to the Hub,
// including on phones where the frame shows only the parent link.
const AdminLink: FrameLink = ({ href, ...props }) => {
  if (href !== "/") return <AppLink href={href} {...props} />;
  return <BackToHub {...props} />;
};

function BackToHub(props: React.ComponentProps<"a">) {
  const t = useT(navMessages);
  const app = useAuthConfig()?.appName || DEFAULT_APP_NAME;
  const label = app === DEFAULT_APP_NAME ? t("backToHub") : t("backToApp", { app });
  return (
    <Link
      {...props}
      to={lastHubPage.pathname}
      search={lastHubPage.search}
      activeOptions={{ exact: true }}
      className={cn(
        props.className,
        buttonVariants({ variant: "outline", size: "sm" }),
        "min-w-0 max-w-60 shrink text-foreground",
      )}
      title={label}
      aria-label={label}
    >
      <ArrowLeft aria-hidden />
      <span className="truncate">{label}</span>
    </Link>
  );
}

/** An icon button at the right of the header that opens a page. */
function HeaderLink(props: {
  label: string;
  to: string;
  search?: Record<string, unknown>;
  children: ReactNode;
}) {
  return (
    <Button variant="ghost" size="icon" className="size-8" asChild>
      <Link to={props.to} search={props.search} aria-label={props.label} title={props.label}>
        {props.children}
      </Link>
    </Button>
  );
}
