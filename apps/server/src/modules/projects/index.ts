import type { ServerModule } from "../../core/modules";
import { projectsAgenda } from "./agenda";
import { projectsKnowledge } from "./knowledge";
import routes from "./routes";
import { projectsTools } from "./tools";

/** Projects and their tasks, for people and their AI apps (`docs/projects.md`). */
export const projectsModule: ServerModule = {
  id: "projects",
  api: routes,
  knowledge: projectsKnowledge,
  agenda: [projectsAgenda],
  mcp: projectsTools,
};

// For other modules.
export { createInboxTask } from "./commands";
export { openTasksBetween, taskStates } from "./queries";
export type { Changer } from "./rules";
