import { useQueries, type QueryClient } from "@tanstack/react-query";
import type { AgendaPart as AgendaPartData, AgendaSourceId } from "@hub/shared/api/agenda";
import { useModules, type AgendaPart } from "@/app/modules";
import { api } from "@/lib/api";

/**
 * Today and the next 7 days: "Needs you today" and "Coming up" share one
 * read of each source.
 */
export const AGENDA_DAYS = 7;

/** Every read of one source's part, whatever the range of days. */
const sourceKey = (source: AgendaSourceId) => ["overview", "agenda", source] as const;

/** For other modules: reads one source's part of the agenda again, for every range of days. */
export function refreshAgenda(client: QueryClient, source: AgendaSourceId) {
  return client.invalidateQueries({ queryKey: sourceKey(source) });
}

/** The agenda parts of the active modules, as the web app shows them. */
export function useAgendaParts(): AgendaPart[] {
  return useModules().flatMap((module) => module.agenda ?? []);
}

/**
 * Each source's part of the person's agenda, today and `days` more, read one
 * by one. Under "overview": a disconnect or a time-zone change reads it again.
 */
export function useAgenda(parts: AgendaPart[], days: number, enabled = true) {
  return useQueries({
    queries: parts.map((part) => ({
      enabled,
      queryKey: [...sourceKey(part.source), days] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<AgendaPartData>(`/agenda/${part.source}`, { days }, signal),
      staleTime: part.staleTime ?? 0,
      refetchOnWindowFocus: true,
      retry: 1,
    })),
  });
}
