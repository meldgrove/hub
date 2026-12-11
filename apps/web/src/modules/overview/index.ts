import { createRoute } from "@tanstack/react-router";
import type { WebModule } from "@/app/modules";
import { appRoute } from "@/routes/app";
import { OverviewPage } from "./overview-page";

/** The start page: the day at a glance. */
const homeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  component: OverviewPage,
});

/** The start page, with the overview cards of the active modules. */
export const overviewModule: WebModule = {
  id: "overview",
  core: true,
  routes: [homeRoute],
  nav: [{ to: "/", label: { en: "Overview", de: "Übersicht" }, order: 10, shortcut: "o" }],
};
