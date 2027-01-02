import { createRoute } from "@tanstack/react-router";
import { adminRoute } from "@/routes/admin";
import { requireRole } from "@/routes/app";
import type { WebModule } from "@/app/modules";
import { code, lazyComponent } from "@/lib/lazy";

const SwitchPage = lazyComponent(() => import("./switch-page"), "SwitchPage");
const switchRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/apps",
  beforeLoad: requireRole("superadmin"),
  loader: code(SwitchPage),
  component: SwitchPage,
});
export const switcherModule: WebModule = {
  id: "switcher",
  core: true,
  adminRoutes: [switchRoute],
  admin: [
    { to: "/admin/apps", label: { en: "App switcher", de: "App-Wechsel" }, role: "superadmin", order: 37 },
  ],
};
