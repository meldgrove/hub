import { useCallback } from "react";
import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { CONNECT_RESULTS, PROVIDERS } from "@hub/shared/api/connections";
import { appRoute, requireRole } from "@/routes/app";
import { useConnectResult } from "@/modules/connections";
import { SettingsPage } from "./settings-page";

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  beforeLoad: requireRole("member"),
  // Where a provider sends the person back after connecting an account.
  validateSearch: z.object({
    provider: z
      .enum([...PROVIDERS, "crm"])
      .optional()
      .catch(undefined),
    connection: z.enum(CONNECT_RESULTS).optional().catch(undefined),
  }),
  component: function SettingsRoute() {
    const search = settingsRoute.useSearch();
    const navigate = settingsRoute.useNavigate();
    const clear = useCallback(
      () => void navigate({ search: {}, replace: true, hash: "connections" }),
      [navigate],
    );
    useConnectResult(search, clear);
    return <SettingsPage />;
  },
});

export const routes: AnyRoute[] = [settingsRoute];
