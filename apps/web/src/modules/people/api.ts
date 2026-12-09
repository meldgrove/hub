import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { PeopleList } from "@hub/shared/api/users";
import { api } from "@/lib/api";

/** Everyone with access, with their teams, and every team for the filter. */
export function usePeople(q: string, team: string | undefined) {
  return useQuery({
    queryKey: ["people", { q, team }] as const,
    queryFn: ({ signal }) => api.get<PeopleList>("/people", { q: q || undefined, team }, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}
