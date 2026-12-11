import { useQueries } from "@tanstack/react-query";
import type { AgendaPart as AgendaPartData } from "@hub/shared/api/agenda";
import { useModules, type AgendaPart } from "@/app/modules";
import { api } from "@/lib/api";

/**
 * Today and the next 7 days: "Needs you today" and "Coming up" share one
 * read of each source.
 */
export const AGENDA_DAYS = 7;

/** The agenda parts of the active modules, as the web app shows them. */
export function useAgendaParts(): AgendaPart[] {
  return useModules().flatMap((module) => module.agenda ?? []);
}

/**
 * Each source's part of the person's agenda, today and `days` more, read one
 * by one. Under "overview": a disconnect or a time-zone change reads it again.
 */
export function useAgenda(parts: AgendaPart[], days: number) {
  return useQueries({
    queries: parts.map((part) => ({
      queryKey: ["overview", "agenda", part.source, days] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<AgendaPartData>(`/agenda/${part.source}`, { days }, signal),
      staleTime: part.staleTime ?? 0,
      refetchOnWindowFocus: true,
      retry: 1,
    })),
  });
}
