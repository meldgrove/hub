import { CalendarDays, CheckSquare, Mail } from "lucide-react";
import type { WebModule } from "@/app/modules";
import { lazyComponent } from "@/lib/lazy";
import { routes, adminRoutes } from "./routes";
import { inboxRevision } from "./day-api";

// The cards load on demand, with the pages that show them (`loadParts` in `app/modules.ts`).
const CrmTasks = lazyComponent(() => import("./crm-follow-ups"), "CrmTasks");
const DueCrmTasks = lazyComponent(() => import("./crm-follow-ups"), "DueCrmTasks");
const CrmLink = lazyComponent(() => import("./crm-account"), "CrmLink");
const ConnectionsCard = lazyComponent(() => import("./connections-card"), "ConnectionsCard");
const DismissEmailButton = lazyComponent(() => import("./day"), "DismissEmailButton");
const EmailTitle = lazyComponent(() => import("./day"), "EmailTitle");
const GmailState = lazyComponent(() => import("./day"), "GmailState");
const ManageAccountsLink = lazyComponent(() => import("./day"), "ManageAccountsLink");
const MeetingsCard = lazyComponent(() => import("./day"), "MeetingsCard");
const MeetingTitle = lazyComponent(() => import("./day"), "MeetingTitle");
const NotionState = lazyComponent(() => import("./day"), "NotionState");
const NotionTasks = lazyComponent(() => import("./day"), "NotionTasks");
const MeetingDetails = lazyComponent(() => import("./prep"), "MeetingDetails");

/** Calendar and Notion reads stay fresh for two minutes. */
const FRESH = 2 * 60_000;

/** Each person's own Google, Notion and CRM accounts. */
export const connectionsModule: WebModule = {
  id: "connections",
  name: { en: "Connected accounts", de: "Verbundene Konten" },
  description: {
    en: "Each person connects their own Google and Notion accounts and sees today's meetings, important emails and Notion tasks that are due on the overview. Superadmins can also offer CRM contact lookup.",
    de: "Alle verbinden ihre eigenen Google- und Notion-Konten und sehen auf der Übersicht die heutigen Termine, wichtige E-Mails und fällige Notion-Aufgaben. Superadmins können auch die CRM-Kontaktsuche freigeben.",
  },
  routes,
  adminRoutes,
  admin: [
    { to: "/admin/crm", role: "superadmin", label: { en: "CRM contacts", de: "CRM-Kontakte" }, order: 46 },
  ],
  overview: [
    { id: "crm-search", place: "header", Component: CrmLink },
    { id: "connections-link", place: "header", Component: ManageAccountsLink },
    { id: "crm-follow-ups", place: "today", Component: DueCrmTasks },
    { id: "meetings", place: "today", Component: MeetingsCard },
  ],
  agenda: [
    {
      source: "notion",
      name: { en: "Notion", de: "Notion" },
      icon: CheckSquare,
      State: NotionState,
      staleTime: FRESH,
    },
    {
      source: "gmail",
      name: { en: "Gmail", de: "Gmail" },
      icon: Mail,
      Title: EmailTitle,
      Action: DismissEmailButton,
      State: GmailState,
      staleTime: FRESH,
      // Recheck on return from Gmail and while mail is visible on the overview.
      watch: { interval: 30_000, revision: inboxRevision },
    },
    // The Meetings card already says when Google cannot be read.
    {
      source: "calendar",
      name: { en: "Calendar", de: "Kalender" },
      icon: CalendarDays,
      Title: MeetingTitle,
      Details: MeetingDetails,
      staleTime: FRESH,
    },
  ],
  tasks: [
    { id: "notion", Component: NotionTasks },
    { id: "crm-follow-ups", Component: CrmTasks },
  ],
  settings: [{ id: "connections", Component: ConnectionsCard }],
};

// For other modules.
export { useNoDueFollowUps } from "./crm-follow-ups";
export { useMeetings } from "./day-api";
export { DismissEmailButton, NextMeeting } from "./day";
export { useConnectResult } from "./connections-card";
