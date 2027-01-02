import { createRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { meQuery } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { requireRole } from "@/routes/app";
import { adminRoute } from "@/routes/admin";
import { rootRoute } from "@/routes/root";
import { code, lazyComponent } from "@/lib/lazy";

// Every page loads on demand, in its own file (`lib/lazy.ts`).
const ActivityPage = lazyComponent(() => import("./activity-page"), "ActivityPage");
const ConsentPage = lazyComponent(() => import("./consent-page"), "ConsentPage");
const ServiceTokensPage = lazyComponent(() => import("./service-tokens-page"), "ServiceTokensPage");

/** The consent screen of AI apps, outside the frame; signed-in people only. */
export const consentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/consent",
  // Only an id: the page sends its decision to /agents/requests/<request>.
  validateSearch: z.object({ request: z.guid().catch("") }),
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.ensureQueryData(meQuery);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        throw redirect({ to: "/sign-in", search: { redirect: location.href } });
      }
      throw error;
    }
  },
  loader: code(ConsentPage),
  component: function ConsentRoute() {
    const { request } = consentRoute.useSearch();
    return <ConsentPage key={request} requestId={request} />;
  },
});

/** Administration → Service tokens. */
export const serviceTokensRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/service-tokens",
  beforeLoad: requireRole("superadmin"),
  loader: code(ServiceTokensPage),
  component: ServiceTokensPage,
});

/** Administration → AI activity. */
export const activityRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/ai-activity",
  beforeLoad: requireRole("superadmin"),
  loader: code(ActivityPage),
  component: ActivityPage,
});
