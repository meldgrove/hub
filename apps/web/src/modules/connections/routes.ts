import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { adminModuleRoute } from "@/routes/admin";
import { moduleRoute, requireRole } from "@/routes/app";

const member = moduleRoute("connections");
const admin = adminModuleRoute("connections");

const lookup = createRoute({
  getParentRoute: () => member,
  path: "/crm",
  beforeLoad: requireRole("member"),
  component: lazyRouteComponent(() => import("./crm-search"), "CrmSearchPage"),
});

const policy = createRoute({
  getParentRoute: () => admin,
  path: "/admin/crm",
  beforeLoad: requireRole("superadmin"),
  component: lazyRouteComponent(() => import("./crm-admin"), "CrmAdminPage"),
});

export const routes: AnyRoute[] = [member.addChildren([lookup])];
export const adminRoutes: AnyRoute[] = [admin.addChildren([policy])];
