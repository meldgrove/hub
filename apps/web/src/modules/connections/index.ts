import { CalendarDays, CheckSquare, Mail } from "lucide-react";
import type { WebModule } from "@/app/modules";
import { CrmTasks, DueCrmTasks } from "./crm-follow-ups";
import { CrmLink } from "./crm-account";
import { routes, adminRoutes } from "./routes";
import { ConnectionsCard } from "./connections-card";
import {
  DismissEmailButton,
  EmailTitle,
  GmailState,
  ManageAccountsLink,
  MeetingsCard,
  MeetingTitle,
  NotionState,
  NotionTasks,
} from "./day";
import { MeetingDetails } from "./prep";
import { inboxRevision } from "./day-api";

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
