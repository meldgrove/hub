import { createRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { meQuery } from "@/hooks/use-me";
import { ApiError } from "@/lib/api";
import { rootRoute } from "@/routes/root";
import { ConsentPage } from "./consent-page";

/** The consent screen of AI apps, outside the frame; signed-in people only. */
export const consentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/consent",
  validateSearch: z.object({ request: z.string().max(100).catch("") }),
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
  component: function ConsentRoute() {
    const { request } = consentRoute.useSearch();
    return <ConsentPage key={request} requestId={request} />;
  },
});
