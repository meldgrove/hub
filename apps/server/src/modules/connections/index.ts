import type { ServerModule } from "../../core/modules";
import { calendarAgenda, gmailAgenda, notionAgenda } from "./agenda";
import { crmTools } from "./crm-search";
import { crmCommand } from "./crm-policy";
import routes from "./routes";

/**
 * Connections: each person's own Google (Calendar, Gmail) and Notion
 * accounts for the overview, morning brief and Meetings. CRM is a separate,
 * explicit name lookup, also available to individually approved AI apps.
 */
export const connectionsModule: ServerModule = {
  id: "connections",
  api: routes,
  mcp: crmTools,
  commands: [crmCommand],
  agenda: [notionAgenda, gmailAgenda, calendarAgenda],
};

// For other modules.
export { crmPermission } from "./crm-search";
export { calendarEventOf, calendarOf, emailsOf, meetingsOf, tasksOf, type Person } from "./sources";
export type { CalendarEvent, EmailCandidate } from "./google";
export { hasActiveConnection, withActiveConnection } from "./store";
