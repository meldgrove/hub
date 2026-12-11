import type { ServerModule } from "../../core/modules";
import { getDb } from "../../db/client";
import { deleteOldLogs } from "./commands";
import { meetingsKnowledge } from "./knowledge";
import routes from "./routes";
import { retentionMonths } from "./settings";
import { meetingsTools } from "./tools";

/** Meeting logs: notes, decisions and tasks of each meeting (`docs/meetings.md`). */
export const meetingsModule: ServerModule = {
  id: "meetings",
  api: routes,
  knowledge: meetingsKnowledge,
  mcp: meetingsTools,
  jobs: [
    // Logs older than the admins' limit go, and old "Don't log" choices.
    {
      task: "meetings-retention",
      monitor: "hub-meetings-retention",
      minutes: 60,
      firstDelayMs: 60_000,
      run: async () => deleteOldLogs(getDb(), await retentionMonths(getDb())),
    },
  ],
};
