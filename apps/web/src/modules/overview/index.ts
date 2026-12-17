import { createRoute } from "@tanstack/react-router";
import type { WebModule } from "@/app/modules";
import { appRoute } from "@/routes/app";
import { CalmButton } from "./calm-button";
import { OverviewPage } from "./overview-page";
import { MyTasksPage } from "./tasks-page";

/** The start page: the day at a glance. */
const homeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  component: OverviewPage,
});

/** My tasks, from the modules that have some (`tasks`). */
const tasksRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/tasks",
  component: MyTasksPage,
});

/** The start page with the overview cards of the active modules, and My tasks. */
export const overviewModule: WebModule = {
  id: "overview",
  core: true,
  headerAction: CalmButton,
  routes: [homeRoute, tasksRoute],
  nav: [
    { to: "/", label: { en: "Overview", de: "Übersicht" }, order: 10, shortcut: "o" },
    { to: "/tasks", label: { en: "My tasks", de: "Meine Aufgaben" }, order: 12, shortcut: "t" },
  ],
};

// For other modules.
export { refreshAgenda, removeAgendaItem, useOverviewAgenda } from "./agenda-api";
export { needsYouToday } from "./needs-you";
