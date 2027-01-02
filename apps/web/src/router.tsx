import { createRouter, type RouterHistory } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { queryClient } from "@/lib/query";
import { ModulesContext } from "@/app/modules";
import { rootRoute } from "@/routes/root";
import { adminRoute } from "@/routes/admin";
import { appRoute } from "@/routes/app";
import { signInRoute } from "@/routes/sign-in";
import { MODULES } from "@/modules";
import { LoadingState } from "@meldgrove/ui/states";

const routeTree = rootRoute.addChildren([
  signInRoute,
  ...MODULES.flatMap((module) => module.rootRoutes ?? []),
  appRoute.addChildren(MODULES.flatMap((module) => module.routes ?? [])),
  adminRoute.addChildren(MODULES.flatMap((module) => module.adminRoutes ?? [])),
]);

/** The app's router; tests pass a memory history and their own query client. */
export function createAppRouter(options: { history?: RouterHistory; queryClient?: QueryClient } = {}) {
  return createRouter({
    routeTree,
    history: options.history,
    context: { queryClient: options.queryClient ?? queryClient, modules: MODULES },
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    defaultPendingComponent: () => <LoadingState />,
    scrollRestoration: true,
    // Every page can read the modules (`useModules`), without importing them.
    Wrap: ({ children }) => <ModulesContext.Provider value={MODULES}>{children}</ModulesContext.Provider>,
  });
}

export const router = createAppRouter();
