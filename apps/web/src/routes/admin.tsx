import { createRoute } from "@tanstack/react-router";
import type { ModuleId } from "@hub/shared/api/modules";
import { AdminLayout, loadFrame } from "@/components/layout/app-layout";
import { requireModule, requireRole, requireSignIn } from "./app";
import { rootRoute } from "./root";

/**
 * The administration: its own area at `/admin/…`, with its own sidebar, for
 * admins only (everyone else sees "not found"; the server checks access
 * too). Modules add their pages as children (`adminRoutes`).
 */
export const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "admin",
  beforeLoad: async (options) => {
    await requireSignIn(options);
    await requireRole("admin")(options);
  },
  loader: loadFrame,
  component: AdminLayout,
});

/** The parent of a module's administration pages: "not found" while an admin has turned the module off. */
export function adminModuleRoute(id: ModuleId) {
  return createRoute({
    getParentRoute: () => adminRoute,
    id: `admin-module-${id}`,
    beforeLoad: requireModule(id),
  });
}
