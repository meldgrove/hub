import { createRoute } from "@tanstack/react-router";
import { loadParts, type WebModule } from "@/app/modules";
import { meQuery } from "@/hooks/use-me";
import { lazyComponent, loadCode } from "@/lib/lazy";
import { appRoute } from "@/routes/app";
import { CalmButton } from "./calm-button";

const OverviewPage = lazyComponent(() => import("./overview-page"), "OverviewPage");
const MyTasksPage = lazyComponent(() => import("./tasks-page"), "MyTasksPage");

/** The start page: the day at a glance. */
const homeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  loader: async ({ context }) => {
    const { modules } = await context.queryClient.ensureQueryData(meQuery);
    await Promise.all([
      loadCode([OverviewPage]),
      loadParts(context.modules, modules, ({ overview = [], agenda = [] }) => [
        ...overview.map((part) => part.Component),
        ...agenda.flatMap(({ Title, Action, State, Details }) =>
          [Title, Action, State, Details].filter((part) => part !== undefined),
        ),
      ]),
    ]);
  },
  component: OverviewPage,
});

/** My tasks, from the modules that have some (`tasks`). */
const tasksRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/tasks",
  loader: async ({ context }) => {
    const { modules } = await context.queryClient.ensureQueryData(meQuery);
    await Promise.all([
      loadCode([MyTasksPage]),
      loadParts(context.modules, modules, ({ tasks = [] }) => tasks.map((part) => part.Component)),
    ]);
  },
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
