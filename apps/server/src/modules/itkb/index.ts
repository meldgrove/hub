import type { ServerModule } from "../../core/modules";
import { itkbHooks } from "./hooks";
import { itkbKnowledge } from "./knowledge";

/**
 * The IT knowledge base (`docs/it-knowledge-base.md`): the pages its site
 * sends to the webhook, for search and AI apps. Offers nothing to other
 * modules.
 */
export const itkbModule: ServerModule = {
  id: "itkb",
  hooks: itkbHooks(),
  knowledge: itkbKnowledge,
};
