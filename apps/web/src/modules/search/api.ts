import { useQuery } from "@tanstack/react-query";
import type { MemberResults, SearchFilters, SearchOptions } from "@hub/shared/api/search";
import { useTimeZone } from "@/hooks/use-me";
import { api } from "@/lib/api";

export const RESULT_LIMIT = 50;

export function useSearch(q: string, filters: SearchFilters) {
  const zone = useTimeZone();
  const timeZone = filters.from || filters.to ? zone : undefined;
  const query = { ...filters, q, timeZone, limit: RESULT_LIMIT };
  return useQuery({
    queryKey: ["search", query],
    queryFn: ({ signal }) => api.get<MemberResults>("/search", query, signal),
    enabled: q !== "",
    // Access can change while the person is away. Don't reuse earlier results or choices.
    gcTime: 0,
  });
}

export function useSearchOptions() {
  return useQuery({
    queryKey: ["search", "filters"],
    queryFn: ({ signal }) => api.get<SearchOptions>("/search/filters", undefined, signal),
    gcTime: 0,
  });
}
