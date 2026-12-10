import { useQuery } from "@tanstack/react-query";
import type { EmailList, MeetingList, TaskList } from "@hub/shared/api/overview";
import { api } from "@/lib/api";

/** Read from the person's accounts each time; a short cache keeps page changes quick. */
const fresh = { staleTime: 2 * 60_000, refetchOnWindowFocus: true, retry: 1 } as const;

export function useMeetings() {
  return useQuery({
    queryKey: ["overview", "meetings"] as const,
    queryFn: ({ signal }) => api.get<MeetingList>("/overview/meetings", undefined, signal),
    ...fresh,
  });
}

export function useEmails() {
  return useQuery({
    queryKey: ["overview", "emails"] as const,
    queryFn: ({ signal }) => api.get<EmailList>("/overview/emails", undefined, signal),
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
