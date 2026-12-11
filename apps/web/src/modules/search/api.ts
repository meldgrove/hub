import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { SearchResults } from "@hub/shared/api/search";
import { api } from "@/lib/api";

/** Documents across the Hub for a query, by words and, when set up, by meaning. */
export function useSearch(q: string) {
  return useQuery({
    queryKey: ["search", { q }] as const,
    queryFn: ({ signal }) => api.get<SearchResults>("/search", { q, limit: 50 }, signal),
    enabled: q !== "",
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
