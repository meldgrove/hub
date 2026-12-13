import { createRoute } from "@tanstack/react-router";
import { adminRoute } from "@/routes/admin";
import { requireRole } from "@/routes/app";
import type { WebModule } from "@/app/modules";
import { SwitchPage } from "./switch-page";
const switchRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/apps",
  beforeLoad: requireRole("superadmin"),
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
