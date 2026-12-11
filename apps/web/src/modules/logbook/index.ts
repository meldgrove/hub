import { Scale } from "lucide-react";
import type { WebModule } from "@/app/modules";
import { adminRoutes, routes } from "./routes";
import { LogbookTasks, StepTitle } from "./tasks-page";

/** Updates, decisions and learnings, and the consent process. */
export const logbookModule: WebModule = {
  id: "logbook",
  name: { en: "Logbook", de: "Logbuch" },
  description: {
    en: "Updates, decisions and learnings, and proposals decided by consent. New decisions show in the morning brief.",
    de: "Updates, Entscheidungen und Learnings, und Vorschläge, die im Konsent entschieden werden. Neue Entscheidungen erscheinen im Morgenüberblick.",
  },
  routes,
  adminRoutes,
  nav: [{ to: "/logbook", label: { en: "Logbook", de: "Logbuch" }, order: 20, shortcut: "l" }],
  admin: [
    { to: "/admin/logbook", label: { en: "Logbook settings", de: "Logbuch-Einstellungen" }, order: 40 },
  ],
  tasks: [{ id: "logbook", Component: LogbookTasks }],
  agenda: [{ source: "logbook", name: { en: "Logbook", de: "Logbuch" }, icon: Scale, Title: StepTitle }],
};
