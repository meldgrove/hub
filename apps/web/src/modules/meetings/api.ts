import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type {
  LogList,
  LogHistory,
  LogRef,
  MeetingLog,
  MeetingSettings,
  MeetingsOverview,
  UnloggedList,
} from "@hub/shared/api/meetings";
import type { PeopleList } from "@hub/shared/api/users";
import { api } from "@/lib/api";

export const meetingKeys = {
  all: ["meetings"] as const,
  overview: ["meetings", "overview"] as const,
  unlogged: ["meetings", "unlogged"] as const,
  logs: ["meetings", "logs"] as const,
  log: (id: string) => ["meetings", "log", id] as const,
  settings: ["meetings", "settings"] as const,
};

/** Read from the person's calendar; a short cache keeps page changes quick. */
const fresh = { staleTime: 2 * 60_000, refetchOnWindowFocus: true, retry: 1 } as const;

export function useMeetingsOverview(enabled = true) {
  return useQuery({
    enabled,
    queryKey: meetingKeys.overview,
    queryFn: ({ signal }) => api.get<MeetingsOverview>("/meetings/overview", undefined, signal),
    ...fresh,
  });
}

export function useUnlogged() {
  return useQuery({
    queryKey: meetingKeys.unlogged,
    queryFn: ({ signal }) => api.get<UnloggedList>("/meetings/unlogged", undefined, signal),
    ...fresh,
  });
}

export const logsQuery = infiniteQueryOptions({
  queryKey: meetingKeys.logs,
  queryFn: ({ signal, pageParam }) => api.get<LogList>("/meetings/logs", { page: pageParam }, signal),
  initialPageParam: 1,
  getNextPageParam: (last, pages) => (last.more ? pages.length + 1 : undefined),
});

export function useLogs() {
  return useInfiniteQuery(logsQuery);
}

export const logQuery = (id: string) =>
  queryOptions({
    queryKey: meetingKeys.log(id),
    queryFn: ({ signal }) =>
      api.get<MeetingLog>(`/meetings/logs/${encodeURIComponent(id)}`, { history: "omit" }, signal),
  });

export function useLog(id: string) {
  return useQuery(logQuery(id));
}

export function useLogHistory(id: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: [...meetingKeys.log(id), "history"],
    queryFn: ({ signal }) =>
      api.get<LogHistory>(`/meetings/logs/${encodeURIComponent(id)}/history`, undefined, signal),
  });
}

export function useMeetingSettings() {
  return useQuery({
    queryKey: meetingKeys.settings,
    queryFn: ({ signal }) => api.get<MeetingSettings>("/meetings/settings", undefined, signal),
  });
}

/** Everyone with access, for choosing people. */
export function usePeople() {
  return useQuery({
    queryKey: ["meetings", "people"] as const,
    queryFn: ({ signal }) => api.get<PeopleList>("/people", undefined, signal),
    staleTime: 5 * 60_000,
  });
}

/** A write under /meetings; afterwards every meetings query loads again. */
export function useMeetingAction() {
  const client = useQueryClient();
  return async <T = void>(method: "post" | "put" | "delete", to: string, body?: unknown) => {
    const result =
      method === "delete"
        ? await api.delete<T>(`/meetings${to}`)
        : await api[method]<T>(`/meetings${to}`, body);
    await client.invalidateQueries({ queryKey: meetingKeys.all });
    return result;
  };
}

/** "Log": opens the meeting's log (the first person starts it) and goes there. */
export function useOpenLog() {
  const act = useMeetingAction();
  const navigate = useNavigate();
  return async (meeting: { eventId: string; logId: string | null }) => {
    const id =
      meeting.logId ?? (await act<LogRef>("post", "/logs/from-calendar", { eventId: meeting.eventId })).id;
    await navigate({ to: "/meetings/$id", params: { id } });
  };
}
