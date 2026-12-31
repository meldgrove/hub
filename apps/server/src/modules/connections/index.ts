import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../../db/client";
import { connectionRequests, connections } from "./schema";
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
  secrets: [
    { table: "connections", column: "access_token" },
    // A running refresh finds its row by the stored refresh token (refresh.ts).
    { table: "connections", column: "refresh_token", inUse: "refreshing_until > now()" },
    { table: "connection_requests", column: "code_verifier", expires: true },
  ],
  agenda: [notionAgenda, gmailAgenda, calendarAgenda],
};

// For other modules.
export { crmPermission } from "./crm-search";
export {
  accountSourceStates,
  calendarEventOf,
  calendarOf,
  emailsOf,
  meetingsOf,
  tasksOf,
  type Person,
} from "./sources";
export type { CalendarEvent, EmailCandidate } from "./google";
export { hasActiveConnection, withActiveConnection } from "./store";

/** Expire unfinished links and discard CRM grants when staff authorization ends. */
export async function clearStaffLinks(tx: Tx, ids: string[]) {
  await tx.delete(connectionRequests).where(inArray(connectionRequests.userId, ids));
  await tx.delete(connections).where(and(eq(connections.provider, "crm"), inArray(connections.userId, ids)));
}
