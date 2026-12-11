import type { WebModule } from "@/app/modules";
import { ConnectedAppsCard } from "./apps-card";
import { consentRoute } from "./routes";

/** AI apps (core): connecting Claude, Le Chat or ChatGPT (consent screen, My settings). */
export const agentsModule: WebModule = {
  id: "agents",
  core: true,
  rootRoutes: [consentRoute],
  settings: [{ id: "ai-apps", Component: ConnectedAppsCard }],
};
