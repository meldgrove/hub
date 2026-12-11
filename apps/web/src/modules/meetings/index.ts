import type { WebModule } from "@/app/modules";
import { MeetingsCard } from "./meetings-card";
import { adminRoutes, routes } from "./routes";

/** Meeting logs: what came out of each meeting. */
export const meetingsModule: WebModule = {
  id: "meetings",
  name: { en: "Meetings", de: "Meetings" },
  description: {
    en: "A shared log for each meeting: notes, decisions and tasks. After a meeting in someone's calendar, the overview asks what came out of it.",
    de: "Ein gemeinsames Protokoll für jedes Meeting: Notizen, Entscheidungen und Aufgaben. Nach einem Meeting im Kalender fragt die Übersicht, was herauskam.",
  },
  routes,
  adminRoutes,
  nav: [{ to: "/meetings", label: { en: "Meetings", de: "Meetings" }, order: 17, shortcut: "m" }],
  admin: [
    { to: "/admin/meetings", label: { en: "Meetings settings", de: "Meetings-Einstellungen" }, order: 42 },
  ],
  overview: [{ id: "meeting-logs", place: "today", Component: MeetingsCard }],
};
