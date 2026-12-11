import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { adminModuleRoute } from "@/routes/admin";
import { moduleRoute, requireRole } from "@/routes/app";
import { MeetingsAdminPage } from "./admin-page";
import { LogPage } from "./log-page";
import { MeetingsPage } from "./meetings-page";
import { NewLogPage } from "./new-log-page";

/** Every page of Meetings: "not found" while the module is turned off. */
const meetingsRoute = moduleRoute("meetings");

const listRoute = createRoute({
  getParentRoute: () => meetingsRoute,
  path: "/meetings",
  beforeLoad: requireRole("member"),
  component: MeetingsPage,
});

const newRoute = createRoute({
  getParentRoute: () => meetingsRoute,
  path: "/meetings/new",
  beforeLoad: requireRole("member"),
  component: NewLogPage,
});

const logRoute = createRoute({
  getParentRoute: () => meetingsRoute,
  path: "/meetings/$id",
  beforeLoad: requireRole("member"),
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
  component: MeetingsAdminPage,
});

export const routes: AnyRoute[] = [meetingsRoute.addChildren([listRoute, newRoute, logRoute])];
export const adminRoutes: AnyRoute[] = [meetingsAdminRoute.addChildren([settingsRoute])];
