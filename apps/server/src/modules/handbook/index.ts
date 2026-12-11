import type { ServerModule } from "../../core/modules";
import { pruneHandbook } from "./jobs";
import { handbookKnowledge } from "./knowledge";
import routes from "./routes";
import { handbookTools } from "./tools";

/**
 * The Handbook (`docs/handbook.md`): spaces of Markdown pages with their
 * history, change sets for suggestions and AI apps, edit locks and
 * uploads. Offers nothing to other modules.
 */
export const handbookModule: ServerModule = {
  id: "handbook",
  api: routes,
  knowledge: handbookKnowledge,
  mcp: handbookTools,
  jobs: [
    {
      task: "handbook-prune",
      monitor: "hub-handbook-prune",
      minutes: 60,
      firstDelayMs: 60_000,
      run: () => pruneHandbook(),
    },
  ],
};
