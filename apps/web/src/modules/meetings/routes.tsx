import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { adminModuleRoute } from "@/routes/admin";
import { moduleRoute, requireRole } from "@/routes/app";
import { code, lazyComponent } from "@/lib/lazy";
import { logQuery, logsQuery } from "./api";

// Every page loads on demand, in its own file (`lib/lazy.ts`).
const MeetingsPage = lazyComponent(() => import("./meetings-page"), "MeetingsPage");
const NewLogPage = lazyComponent(() => import("./new-log-page"), "NewLogPage");
const LogPage = lazyComponent(() => import("./log-page"), "LogPage");
const MeetingsAdminPage = lazyComponent(() => import("./admin-page"), "MeetingsAdminPage");

/** Every page of Meetings: "not found" while the module is turned off. */
const meetingsRoute = moduleRoute("meetings");

const listRoute = createRoute({
  getParentRoute: () => meetingsRoute,
  path: "/meetings",
  beforeLoad: async ({ context, preload }) => {
    await requireRole("member")({ context });
    // Reads the logs while the page's code loads (never on hover, see `lib/lazy.ts`).
    if (!preload) void context.queryClient.prefetchInfiniteQuery(logsQuery);
  },
  loader: code(MeetingsPage),
  component: MeetingsPage,
});

const newRoute = createRoute({
  getParentRoute: () => meetingsRoute,
  path: "/meetings/new",
  beforeLoad: requireRole("member"),
  loader: code(NewLogPage),
  component: NewLogPage,
});

const logRoute = createRoute({
  getParentRoute: () => meetingsRoute,
  path: "/meetings/$id",
  beforeLoad: async ({ context, params, preload }) => {
    await requireRole("member")({ context });
    if (!preload) void context.queryClient.prefetchQuery(logQuery(params.id));
  },
  loader: code(LogPage),
  component: function LogRoute() {
    const { id } = logRoute.useParams();
    return <LogPage key={id} id={id} />;
  },
});

/** Administration → Meetings settings: "not found" while Meetings is turned off. */
const meetingsAdminRoute = adminModuleRoute("meetings");

const settingsRoute = createRoute({
  getParentRoute: () => meetingsAdminRoute,
  path: "/admin/meetings",
  loader: code(MeetingsAdminPage),
  component: MeetingsAdminPage,
});

export const routes: AnyRoute[] = [meetingsRoute.addChildren([listRoute, newRoute, logRoute])];
export const adminRoutes: AnyRoute[] = [meetingsAdminRoute.addChildren([settingsRoute])];
