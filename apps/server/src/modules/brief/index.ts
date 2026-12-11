import type { ServerModule } from "../../core/modules";
import routes from "./routes";
import { BRIEF_JOB_MINUTES, runBriefs } from "./schedule";

/**
 * The morning brief: a short summary of each person's day by the
 * installation's AI model, from their accounts (Connections) and new
 * decisions (Logbook, when active).
 */
export const briefModule: ServerModule = {
  id: "brief",
  api: routes,
  jobs: [
    {
      task: "morning-briefs",
      monitor: "hub-morning-briefs",
      minutes: BRIEF_JOB_MINUTES,
      firstDelayMs: 30_000,
      run: () => runBriefs(),
    },
  ],
};

// For other modules.
export { emailPicker, type EmailPicker } from "./emails";
