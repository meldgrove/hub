import type { WebModule } from "@/app/modules";
import { lazyComponent } from "@/lib/lazy";
import { activityRoute, consentRoute, serviceTokensRoute } from "./routes";

const ConnectedAppsCard = lazyComponent(() => import("./apps-card"), "ConnectedAppsCard");

/**
 * AI apps and bots (core): connecting Claude, Le Chat or ChatGPT (consent
 * screen, My settings), service tokens for bots and the log of what apps
 * and bots asked (Administration).
 */
export const agentsModule: WebModule = {
  id: "agents",
  core: true,
  adminRoutes: [serviceTokensRoute, activityRoute],
  rootRoutes: [consentRoute],
  admin: [
    {
      to: "/admin/service-tokens",
      role: "superadmin",
      label: { en: "Service tokens", de: "Service-Tokens" },
      order: 35,
    },
    {
      to: "/admin/ai-activity",
      role: "superadmin",
      label: { en: "AI activity", de: "KI-Aktivität" },
      order: 80,
    },
  ],
  settings: [{ id: "ai-apps", Component: ConnectedAppsCard }],
};

// For other modules.
export { refreshAiApps } from "./api";
