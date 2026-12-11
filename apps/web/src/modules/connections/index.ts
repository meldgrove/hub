import type { WebModule } from "@/app/modules";
import { ConnectionsCard } from "./connections-card";
import { EmailsCard, ManageAccountsLink, MeetingsCard, TasksCard } from "./day";

/** Each person's own Google and Notion accounts, read for the overview. */
export const connectionsModule: WebModule = {
  id: "connections",
  name: { en: "Connected accounts", de: "Verbundene Konten" },
  description: {
    en: "Each person connects their own Google and Notion accounts and sees today's meetings, important emails and open tasks on the overview.",
    de: "Alle verbinden ihre eigenen Google- und Notion-Konten und sehen auf der Übersicht die heutigen Termine, wichtige E-Mails und offene Aufgaben.",
  },
  overview: [
    { id: "connections-link", place: "header", Component: ManageAccountsLink },
    { id: "meetings", place: "grid", Component: MeetingsCard },
    { id: "emails", place: "grid", Component: EmailsCard },
    { id: "tasks", place: "grid", Component: TasksCard },
  ],
  settings: [{ id: "connections", Component: ConnectionsCard }],
};

// For other modules.
export { useConnectResult } from "./connections-card";
