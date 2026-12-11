import type { WebModule } from "@/app/modules";
import { ImportantDecisionsCard } from "./important-decisions";
import { routes } from "./routes";
import { LogbookTasks } from "./tasks-page";

/** Updates, decisions and learnings, and the consent process. */
export const logbookModule: WebModule = {
  id: "logbook",
  name: { en: "Logbook", de: "Logbuch" },
  description: {
    en: "Updates, decisions and learnings, and proposals decided by consent. Important decisions show on the overview and in the morning brief.",
    de: "Updates, Entscheidungen und Learnings, und Vorschläge, die im Konsent entschieden werden. Wichtige Entscheidungen erscheinen auf der Übersicht und im Morgenüberblick.",
  },
  routes,
  nav: [{ to: "/logbook", label: { en: "Logbook", de: "Logbuch" }, order: 20, shortcut: "l" }],
  admin: [
    { to: "/admin/logbook", label: { en: "Logbook settings", de: "Logbuch-Einstellungen" }, order: 40 },
  ],
  overview: [{ id: "decisions", place: "grid", Component: ImportantDecisionsCard }],
  tasks: [{ id: "logbook", Component: LogbookTasks }],
};
