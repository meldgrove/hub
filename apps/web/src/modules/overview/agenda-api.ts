import { useQueries, useQueryClient, type Query, type QueryClient } from "@tanstack/react-query";
import {
  AGENDA_SOURCES,
  type AgendaItem,
  type AgendaPart as AgendaPartData,
  type AgendaSourceId,
} from "@hub/shared/api/agenda";
import { useModules, type AgendaPart } from "@/app/modules";
import { api } from "@/lib/api";

/**
 * Today and the next 7 days: "Needs you today" and "Coming up" share one
 * read of each source.
 */
export const AGENDA_DAYS = 7;

/** Every read of one source's part, whatever the range of days. */
const sourceKey = (source: AgendaSourceId) => ["overview", "agenda", source] as const;

/** Follow the same rows as Needs you today without starting another read or timer. */
export function useOverviewAgenda() {
  const parts = AGENDA_SOURCES.map((source) => ({ source }));
  const results = useAgenda(parts, AGENDA_DAYS, { enabled: false });
  return (source: AgendaSourceId) => results[AGENDA_SOURCES.indexOf(source)]!;
}

/** For other modules: reads one source's part of the agenda again, for every range of days. */
export function refreshAgenda(client: QueryClient, source: AgendaSourceId) {
  return client.invalidateQueries({ queryKey: sourceKey(source) });
}

/** Drop the row from every range without waiting for another read of the provider. */
export async function removeAgendaItem(client: QueryClient, item: Pick<AgendaItem, "source" | "id" | "at">) {
  const filter = { queryKey: sourceKey(item.source) };
  await client.cancelQueries(filter);
  client.setQueriesData<AgendaPartData>(
    filter,
    (data) =>
      data && {
        ...data,
        items: data.items.filter((row) => row.id !== item.id || row.at !== item.at),
      },
  );
}

/** The agenda parts of the active modules, as the web app shows them. */
export function useAgendaParts(): AgendaPart[] {
  return useModules().flatMap((module) => module.agenda ?? []);
}

/**
 * Each source's part of the person's agenda, today and `days` more, read one
 * by one. Under "overview": a disconnect or a time-zone change reads it again.
 */
export function useAgenda(
  parts: Pick<AgendaPart, "source" | "staleTime" | "watch">[],
  days: number,
  { enabled = true, watch = false } = {},
) {
  const client = useQueryClient();
  return useQueries({
    queries: parts.map((part) => {
      const queryKey = [...sourceKey(part.source), days] as const;
      const interval = (query: Query<AgendaPartData>) =>
        watch && part.watch && query.state.data?.items.length ? part.watch.interval : false;
      return {
        enabled,
        queryKey,
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const cached = client.getQueryState<AgendaPartData>(queryKey);
          if (part.watch && cached?.data?.revision && !cached.isInvalidated && cached.data.items.length) {
            if ((await part.watch.revision(signal)) === cached.data.revision) return cached.data;
          }
          return api.get<AgendaPartData>(`/agenda/${part.source}`, { days }, signal);
        },
        staleTime: (query: Query<AgendaPartData>) => (interval(query) ? 0 : (part.staleTime ?? 0)),
        refetchOnWindowFocus: true,
        refetchInterval: interval,
        retry: 1,
      };
    }),
  });
}
