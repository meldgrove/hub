import type { ServerModule } from "../../core/modules";
import routes from "./routes";

/**
 * Connections: each person's own Google (Calendar, Gmail) and Notion
 * accounts, read for the overview and the morning brief.
 */
export const connectionsModule: ServerModule = { id: "connections", api: routes };

// For other modules.
export { emailsOf, meetingsOf, tasksOf, type Person } from "./sources";
export type { EmailCandidate } from "./google";
export { hasActiveConnection, withActiveConnection } from "./store";
