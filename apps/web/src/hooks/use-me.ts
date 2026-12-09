import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { Me } from "@hub/shared/api/users";
import { hasRole, type Role } from "@hub/shared/roles";
import { api } from "@/lib/api";
import { browserLocale, browserTimeZone, type Locale } from "@/i18n";

export const meQuery = { queryKey: ["me"] as const, queryFn: () => api.get<Me>("/me"), staleTime: 60_000 };

/** The signed-in person. Only use inside the signed-in app (its route loads it first). */
export function useMe(): Me {
  return useSuspenseQuery(meQuery).data;
}

/**
 * The signed-in person once the app has loaded them, without fetching: the
 * sign-in page and the root route read it too.
 */
function useLoadedMe(): Me | undefined {
  return useQuery({ ...meQuery, enabled: false }).data;
}

/** The person's language; before sign-in, the browser's. */
export function useAppLocale(): Locale {
  return useLoadedMe()?.locale ?? browserLocale();
}

/** The person's time zone; without one, the browser's. */
export function useTimeZone(): string | undefined {
  return useLoadedMe()?.timeZone ?? browserTimeZone() ?? undefined;
}

/** True from this role up. Roles only hide affordances; the server checks access. */
export function useHasRole(role: Role): boolean {
  return hasRole(useMe().role, role);
}
