import { useCallback } from "react";
import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { CONNECT_RESULTS, PROVIDERS } from "@hub/shared/api/connections";
import { appRoute, requireRole } from "@/routes/app";
import { loadParts } from "@/app/modules";
import { meQuery } from "@/hooks/use-me";
import { lazyComponent, loadCode } from "@/lib/lazy";

const SettingsPage = lazyComponent(() => import("./connected-settings"), "ConnectedSettingsPage");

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
  loader: async ({ context }) => {
    const { modules } = await context.queryClient.ensureQueryData(meQuery);
    await Promise.all([
      loadCode([SettingsPage]),
      loadParts(context.modules, modules, ({ settings = [] }) => settings.map((part) => part.Component)),
    ]);
  },
  component: function SettingsRoute() {
    const search = settingsRoute.useSearch();
    const navigate = settingsRoute.useNavigate();
    const clear = useCallback(
      () => void navigate({ search: {}, replace: true, hash: "connections" }),
      [navigate],
    );
    return <SettingsPage result={search} onShown={clear} />;
  },
});

export const routes: AnyRoute[] = [settingsRoute];
