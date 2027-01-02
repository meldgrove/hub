import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { adminModuleRoute } from "@/routes/admin";
import { moduleRoute, requireRole } from "@/routes/app";
import { code, lazyComponent } from "@/lib/lazy";

const CrmSearchPage = lazyComponent(() => import("./crm-search"), "CrmSearchPage");
const CrmAdminPage = lazyComponent(() => import("./crm-admin"), "CrmAdminPage");

const member = moduleRoute("connections");
const admin = adminModuleRoute("connections");

const lookup = createRoute({
  getParentRoute: () => member,
  path: "/crm",
  beforeLoad: requireRole("member"),
  loader: code(CrmSearchPage),
  component: CrmSearchPage,
});

const policy = createRoute({
  getParentRoute: () => admin,
  path: "/admin/crm",
  beforeLoad: requireRole("superadmin"),
  loader: code(CrmAdminPage),
  component: CrmAdminPage,
});

export const routes: AnyRoute[] = [member.addChildren([lookup])];
export const adminRoutes: AnyRoute[] = [admin.addChildren([policy])];
