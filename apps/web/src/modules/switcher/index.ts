import { createRoute } from "@tanstack/react-router";
import { appRoute } from "@/routes/app";
import type { WebModule } from "@/app/modules";
import { AppLinksCard, SwitchPage } from "./switch-page";
const switchRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings/switch",
  component: SwitchPage,
});
export const switcherModule: WebModule = {
  id: "switcher",
  core: true,
  routes: [switchRoute],
  settings: [{ id: "switcher", Component: AppLinksCard }],
};
