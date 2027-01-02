import { useEffect } from "react";
import { createRoute, notFound, Outlet, redirect, type AnyRoute } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { meQuery } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { useAuthConfig } from "@/lib/auth-config";
import { code, lazyComponent } from "@/lib/lazy";
import { adminModuleRoute } from "@/routes/admin";
import { moduleRoute, requireModule } from "@/routes/app";
import { rootRoute } from "@/routes/root";
import { TooltipProvider } from "@meldgrove/ui/tooltip";
import { pageByPathQuery, spaceQuery, treeQuery } from "./page/queries";

/*
 * The Handbook's pages. Every page component loads on demand (its own
 * chunk; the editors, Tiptap and CodeMirror, are large), so the rest of the
 * Hub stays as fast as before. `loader` fetches a page's code with the route,
 * also when a link is hovered (`defaultPreload: "intent"`).
 *
 *   /handbook                          spaces, waiting for review, recent changes
 *   /handbook/changes[/<number>]       change sets
 *   /handbook/tags[/<tag>]             tags
 *   /handbook/<space>                  a space; its screens at /handbook/<space>/-/…
 *   /handbook/<space>/<path>           a page
 *   /handbook/pages/<id>/history[/<n>] a page's history and revisions
 *   /handbook/pages/<id>/edit, /handbook/<space>/-/new   the editors, without the frame
 *   /s/<space>/<path>                  old links from the Handbook app: redirected
 */

const HomePage = lazyComponent(() => import("./home/home-page"), "HomePage");
const ChangeSetsPage = lazyComponent(() => import("./changes/change-sets-page"), "ChangeSetsPage");
const ChangeSetPage = lazyComponent(() => import("./changes/change-set-page"), "ChangeSetPage");
const TagsPage = lazyComponent(() => import("./tags/tags-page"), "TagsPage");
const TagPage = lazyComponent(() => import("./tags/tags-page"), "TagPage");
const SpacePage = lazyComponent(() => import("./spaces/space-page"), "SpacePage");
const SettingsPage = lazyComponent(() => import("./spaces/settings-page"), "SettingsPage");
const TrashPage = lazyComponent(() => import("./spaces/trash-page"), "TrashPage");
const NewPagePage = lazyComponent(() => import("./spaces/new-page-page"), "NewPagePage");
const PageView = lazyComponent(() => import("./pages/page-view"), "PageView");
const EditPage = lazyComponent(() => import("./pages/edit-page"), "EditPage");
const HistoryPage = lazyComponent(() => import("./pages/history-page"), "HistoryPage");
const RevisionPage = lazyComponent(() => import("./pages/revision-page"), "RevisionPage");
const AdminSpacesPage = lazyComponent(() => import("./admin/spaces-page"), "AdminSpacesPage");
const HandbookCrumbs = lazyComponent(() => import("./crumbs"), "HandbookCrumbs");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const checkId = ({ params }: { params: { id: string } }) => {
  if (!UUID.test(params.id)) throw notFound();
};

/** `?changeSet=12` (a number) or `?changeSet=new`. */
const changeSetParam = z
  .union([z.literal("new"), z.coerce.number().int().min(1)])
  .optional()
  .catch(undefined);

/** Every page of the Handbook: "not found" while the module is turned off. */
const handbookRoute = moduleRoute("handbook");

/** The pages in the frame; they name their space and the pages above them in the breadcrumbs. */
const framedRoute = createRoute({
  getParentRoute: () => handbookRoute,
  id: "handbook",
  loader: code(HandbookCrumbs),
  component: function HandbookFrame() {
    return (
      <>
        <HandbookCrumbs />
        <Outlet />
      </>
    );
  },
});

const homeRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook",
  loader: code(HomePage),
  component: HomePage,
});

const STATUSES = ["active", "open", "in_review", "merged", "closed", "all"] as const;

const changeSetsRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/changes",
  validateSearch: z.object({
    status: z.enum(STATUSES).optional().catch(undefined),
    space: z.string().max(40).optional().catch(undefined),
    mine: z.boolean().optional().catch(undefined),
  }),
  loader: code(ChangeSetsPage),
  component: function ChangeSetsRoute() {
    const search = changeSetsRoute.useSearch();
    const navigate = changeSetsRoute.useNavigate();
    return (
      <ChangeSetsPage
        filters={{ status: search.status ?? "active", space: search.space, mine: search.mine }}
        onFilters={(filters) =>
          void navigate({
            search: {
              status: filters.status === "active" ? undefined : filters.status,
              space: filters.space,
              mine: filters.mine || undefined,
            },
            replace: true,
          })
        }
      />
    );
  },
});

const changeSetRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/changes/$number",
  params: {
    parse: (params) => ({ number: z.coerce.number().int().min(1).max(2_147_483_647).parse(params.number) }),
    stringify: (params) => ({ number: String(params.number) }),
  },
  loader: code(ChangeSetPage),
  component: function ChangeSetRoute() {
    const { number } = changeSetRoute.useParams();
    return <ChangeSetPage key={number} number={number} />;
  },
});

const tagsRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/tags",
  loader: code(TagsPage),
  component: TagsPage,
});

const tagRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/tags/$tag",
  loader: code(TagPage),
  component: function TagRoute() {
    const { tag } = tagRoute.useParams();
    return <TagPage key={tag} tag={tag} />;
  },
});

/**
 * A space. Written as the index of /handbook/<space>/ so that the router
 * takes /handbook/<space> here and never for the page route below, whose
 * splat would match it too, empty. Links name it "/handbook/$space".
 */
const spaceRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/$space/",
  // Reads the space while the page's code loads (never on hover, see `lib/lazy.ts`).
  beforeLoad: ({ context, params, preload }) => {
    if (preload) return;
    void context.queryClient.prefetchQuery(spaceQuery(params.space));
    void context.queryClient.prefetchQuery(treeQuery(params.space));
  },
  loader: code(SpacePage),
  component: function SpaceRoute() {
    const { space } = spaceRoute.useParams();
    return <SpacePage key={space} space={space} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/$space/-/settings",
  loader: code(SettingsPage),
  component: function SettingsRoute() {
    const { space } = settingsRoute.useParams();
    return <SettingsPage key={space} space={space} />;
  },
});

const trashRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/$space/-/trash",
  loader: code(TrashPage),
  component: function TrashRoute() {
    const { space } = trashRoute.useParams();
    return <TrashPage key={space} space={space} />;
  },
});

/** The path of a page, from the address. */
const pagePath = (params: { _splat?: string }) => (params._splat ?? "").replace(/\/+$/, "");

/** A page of a space; the space's own screens use /handbook/<space>/-/…, which no page path can start with. */
const pageRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/$space/$",
  // Reads the page while its code loads.
  beforeLoad: ({ context, params, preload }) => {
    if (preload) return;
    void context.queryClient.prefetchQuery(spaceQuery(params.space));
    void context.queryClient.prefetchQuery(pageByPathQuery(params.space, pagePath(params)));
  },
  loader: code(PageView),
  component: function PageRoute() {
    const params = pageRoute.useParams();
    const path = pagePath(params);
    return <PageView key={`${params.space}/${path}`} space={params.space} path={path} />;
  },
});

const historyRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/pages/$id/history",
  beforeLoad: checkId,
  validateSearch: z.object({
    page: z.coerce.number().int().min(1).max(100_000).optional().catch(undefined),
  }),
  loader: code(HistoryPage),
  component: function HistoryRoute() {
    const { id } = historyRoute.useParams();
    const { page } = historyRoute.useSearch();
    const navigate = historyRoute.useNavigate();
    return (
      <HistoryPage
        pageId={id}
        page={page ?? 1}
        onPage={(next) => void navigate({ search: { page: next > 1 ? next : undefined } })}
      />
    );
  },
});

const revisionRoute = createRoute({
  getParentRoute: () => framedRoute,
  path: "/handbook/pages/$id/history/$number",
  beforeLoad: ({ params }) => {
    if (!UUID.test(params.id) || !/^[1-9]\d{0,9}$/.test(params.number)) throw notFound();
  },
  loader: code(RevisionPage),
  component: function RevisionRoute() {
    const { id, number } = revisionRoute.useParams();
    return <RevisionPage key={`${id}-${number}`} pageId={id} number={Number(number)} />;
  },
});

/** Links from the Handbook app (`/s/<space>/<path>`, e.g. bookmarks) lead to the page here. */
const oldPageRoute = createRoute({
  getParentRoute: () => handbookRoute,
  path: "/s/$space/$",
  beforeLoad: async ({ params, location }) => {
    // Loaded here, not with the app: only old links need it.
    const { pageUrl } = await import("@hub/shared/handbook/paths");
    const path = (params._splat ?? "").replace(/\/+$/, "");
    throw redirect({
      href: `${pageUrl(params.space, path)}${location.hash ? `#${location.hash}` : ""}`,
      replace: true,
    });
  },
});

/** The Handbook's pages in the administration: "not found" while the module is turned off. */
const handbookAdminRoute = adminModuleRoute("handbook");

/** Administration → Handbook spaces: every space, for admins, also those they do not read. */
const spacesAdminRoute = createRoute({
  getParentRoute: () => handbookAdminRoute,
  path: "/admin/handbook",
  loader: code(AdminSpacesPage),
  component: AdminSpacesPage,
});

/** Signed in (or to the sign-in page), and the module on. */
async function requireSignIn({
  context,
  location,
}: {
  context: { queryClient: QueryClient };
  location: { href: string };
}) {
  try {
    await context.queryClient.ensureQueryData(meQuery);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
    throw error;
  }
  await requireModule("handbook")({ context });
}

/** The editors take the whole window, without the sidebar and the header. */
const focusRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "handbook-focus",
  beforeLoad: requireSignIn,
  component: function FocusLayout() {
    const appName = useAuthConfig()?.appName || "Hub";
    useEffect(() => {
      document.title = appName;
    }, [appName]);
    return (
      <TooltipProvider delayDuration={300}>
        <main id="main" tabIndex={-1} className="bg-background min-h-svh outline-none">
          <Outlet />
        </main>
      </TooltipProvider>
    );
  },
});

const editRoute = createRoute({
  getParentRoute: () => focusRoute,
  path: "/handbook/pages/$id/edit",
  beforeLoad: checkId,
  validateSearch: z.object({ changeSet: changeSetParam }),
  loader: code(EditPage),
  component: function EditRoute() {
    const { id } = editRoute.useParams();
    const { changeSet } = editRoute.useSearch();
    return <EditPage key={`${id}-${String(changeSet)}`} pageId={id} changeSet={changeSet} />;
  },
});

const newPageRoute = createRoute({
  getParentRoute: () => focusRoute,
  path: "/handbook/$space/-/new",
  validateSearch: z.object({
    parent: z.string().max(400).optional().catch(undefined),
    changeSet: changeSetParam,
  }),
  loader: code(NewPagePage),
  component: function NewPageRoute() {
    const { space } = newPageRoute.useParams();
    const { parent, changeSet } = newPageRoute.useSearch();
    return (
      <NewPagePage
        key={`${space}-${parent ?? ""}-${String(changeSet)}`}
        space={space}
        parent={parent}
        changeSet={changeSet}
      />
    );
  },
});

/** Pages in the frame (children of `appRoute`). */
export const routes: AnyRoute[] = [
  handbookRoute.addChildren([
    framedRoute.addChildren([
      homeRoute,
      changeSetsRoute,
      changeSetRoute,
      tagsRoute,
      tagRoute,
      spaceRoute,
      settingsRoute,
      trashRoute,
      pageRoute,
      historyRoute,
      revisionRoute,
    ]),
    oldPageRoute,
  ]),
];

/** Pages in the administration (children of `adminRoute`). */
export const adminRoutes: AnyRoute[] = [handbookAdminRoute.addChildren([spacesAdminRoute])];

/** The editors, outside the frame (children of `rootRoute`). */
export const rootRoutes: AnyRoute[] = [focusRoute.addChildren([editRoute, newPageRoute])];
