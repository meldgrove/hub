import type { ServerModule } from "../../core/modules";
import { getDb } from "../../db/client";
import { logbookAgenda } from "./agenda";
import { logbookKnowledge } from "./knowledge";
import { refreshReadiness } from "./process";
import routes from "./routes";

/** The Logbook: updates, decisions and learnings, and the consent process (`docs/logbook.md`). */
export const logbookModule: ServerModule = {
  id: "logbook",
  api: routes,
  knowledge: logbookKnowledge,
  agenda: [logbookAgenda],
  jobs: [
    // Proposals become ready to decide when their objection deadline passes.
    {
      task: "logbook-readiness",
      monitor: "hub-logbook-readiness",
      minutes: 5,
      firstDelayMs: 5_000,
      run: () => refreshReadiness(getDb()),
    },
  ],
};

// For other modules.
export { listDecisionsSince, type NewDecision } from "./queries";
