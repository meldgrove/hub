import type { ServerModule } from "../../core/modules";
import { calendarAgenda, gmailAgenda, notionAgenda } from "./agenda";
import routes from "./routes";

/**
 * Connections: each person's own Google (Calendar, Gmail) and Notion
 * accounts, read for the overview, the morning brief and Meetings.
 */
export const connectionsModule: ServerModule = {
  id: "connections",
  api: routes,
  agenda: [notionAgenda, gmailAgenda, calendarAgenda],
};

// For other modules.
export { calendarEntriesOf, calendarEntryOf, emailsOf, meetingsOf, tasksOf, type Person } from "./sources";
export type { CalendarEntry, EmailCandidate } from "./google";
export { hasActiveConnection, withActiveConnection } from "./store";
