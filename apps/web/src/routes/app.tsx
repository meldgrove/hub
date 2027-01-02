import { createRoute, notFound, redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import type { ModuleId } from "@hub/shared/api/modules";
import { hasRole, type Role } from "@hub/shared/roles";
import { ApiError } from "@/lib/api";
import { meQuery } from "@/hooks/use-me";
import { AppLayout, loadFrame } from "@/components/layout/app-layout";
import { rootRoute } from "./root";

/** `beforeLoad` of the signed-in areas: loads the signed-in person and sends everyone else to the sign-in page. */
export async function requireSignIn({
  context,
  location,
}: {
  context: { queryClient: QueryClient };
  location: { href: string };
}) {
  try {
    await context.queryClient.ensureQueryData(meQuery);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
    throw error;
  }
}

/**
 * The signed-in application. Every module's routes are children of this
 * route (`getParentRoute: () => appRoute`); the administration is its own
 * area beside it (`routes/admin.tsx`).
 */
export const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: requireSignIn,
  loader: loadFrame,
  component: AppLayout,
});

/** `beforeLoad` of pages from a role up: others see "not found" (the server enforces access too). */
export function requireRole(role: Role) {
  return async ({ context }: { context: { queryClient: QueryClient } }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!hasRole(me.role, role)) throw notFound();
  };
}

/** `beforeLoad` of a module's pages: "not found" while an admin has turned it off. */
export function requireModule(id: ModuleId) {
  return async ({ context }: { context: { queryClient: QueryClient } }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me.modules.includes(id)) throw notFound();
  };
}

/** The parent of every page of a module that can be turned off. */
export function moduleRoute(id: ModuleId) {
  return createRoute({ getParentRoute: () => appRoute, id: `module-${id}`, beforeLoad: requireModule(id) });
}
