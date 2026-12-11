import type { ServerModule } from "../../core/modules";
import { handbookAgenda } from "./agenda";
import { handbookCommands } from "./commands";
import { gitHooks } from "./git/hooks";
import { syncGitSpaces } from "./git/sync";
import { pruneHandbook } from "./jobs";
import { handbookKnowledge } from "./knowledge";
import routes from "./routes";
import { handbookTools } from "./tools";

/**
 * The Handbook (`docs/handbook.md`): spaces of Markdown pages with their
 * history, change sets for suggestions and AI apps, edit locks and
 * uploads, read-only spaces from GitHub repositories (`git/`), and
 * commands for operators, e.g. moving pages in from Notion (`notion/`).
 * Offers nothing to other modules.
 */
export const handbookModule: ServerModule = {
  id: "handbook",
  api: routes,
  hooks: gitHooks(),
  knowledge: handbookKnowledge,
  agenda: [handbookAgenda],
  mcp: handbookTools,
  commands: handbookCommands,
  jobs: [
    {
      task: "handbook-prune",
      monitor: "hub-handbook-prune",
      minutes: 60,
      firstDelayMs: 60_000,
      run: () => pruneHandbook(),
    },
    {
      task: "handbook-git-sync",
      monitor: "hub-handbook-git-sync",
      minutes: 1,
      firstDelayMs: 20_000,
      run: (signal) => syncGitSpaces(signal),
    },
  ],
};
