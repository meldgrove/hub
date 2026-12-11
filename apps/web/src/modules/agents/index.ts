import type { WebModule } from "@/app/modules";
import { ConnectedAppsCard } from "./apps-card";
import { consentRoute, serviceTokensRoute } from "./routes";

/**
 * AI apps and bots (core): connecting Claude, Le Chat or ChatGPT (consent
 * screen, My settings), and service tokens for bots (Administration).
 */
export const agentsModule: WebModule = {
  id: "agents",
  core: true,
  routes: [serviceTokensRoute],
  rootRoutes: [consentRoute],
  admin: [{ to: "/admin/service-tokens", label: { en: "Service tokens", de: "Service-Tokens" }, order: 35 }],
  settings: [{ id: "ai-apps", Component: ConnectedAppsCard }],
};
