import { useQuery } from "@tanstack/react-query";
import type { MeetingList, MeetingPrep, TaskList } from "@hub/shared/api/overview";
import { api } from "@/lib/api";

/** Read from the person's accounts each time; a short cache keeps page changes quick. */
const fresh = { staleTime: 2 * 60_000, refetchOnWindowFocus: true, retry: 1 } as const;

export function useMeetings({ enabled = true, watch = false } = {}) {
  return useQuery({
    enabled,
    refetchInterval: watch ? fresh.staleTime : false,
    queryKey: ["overview", "meetings"] as const,
    queryFn: ({ signal }) => api.get<MeetingList>("/overview/meetings", undefined, signal),
    ...fresh,
  });
}

export function useTasks() {
  return useQuery({
    queryKey: ["overview", "tasks"] as const,
    queryFn: ({ signal }) => api.get<TaskList>("/overview/tasks", undefined, signal),
    ...fresh,
  });
}

/**
 * What the Hub prepared for a meeting with others; read only while `enabled`.
 * Google's event is read each time, so the prep keeps like the meetings.
 */
export function useMeetingPrep(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ["overview", "prep", id] as const,
    queryFn: ({ signal }) =>
      api.get<MeetingPrep>(`/overview/meetings/${encodeURIComponent(id)}/prep`, undefined, signal),
    enabled,
    ...fresh,
  });
}
