import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  EntryHistory,
  EntryRef,
  ImportantDecisions,
  LogbookOptions,
  NoteValues,
  PickerEntry,
  ProcessSettings,
  TagList,
  Timeline,
  TimelineQuery,
} from "@hub/shared/api/logbook";
import type { DraftValues, EntryDetail, ProposalDefaults, TaskList } from "@hub/shared/api/proposals";
import { api } from "@/lib/api";

export const logbookKeys = {
  all: ["logbook"] as const,
  timeline: (query: TimelineQuery) => ["logbook", "timeline", query] as const,
  entry: (ref: string) => ["logbook", "entry", ref] as const,
  history: (ref: string) => ["logbook", "history", ref] as const,
  note: (ref: string) => ["logbook", "note", ref] as const,
  draft: (ref: string) => ["logbook", "draft", ref] as const,
  options: ["logbook", "options"] as const,
  defaults: ["logbook", "defaults"] as const,
  tasks: ["logbook", "tasks"] as const,
  important: ["logbook", "important"] as const,
  picker: (q: string, supersedable: boolean, exclude?: string) =>
    ["logbook", "picker", { q, supersedable, exclude }] as const,
  tags: ["logbook", "admin", "tags"] as const,
  settings: ["logbook", "admin", "settings"] as const,
};

export function useTimeline(query: TimelineQuery) {
  return useQuery({
    queryKey: logbookKeys.timeline(query),
    queryFn: ({ signal }) => api.get<Timeline>("/logbook/timeline", { ...query }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useEntry(ref: string) {
  return useQuery({
    queryKey: logbookKeys.entry(ref),
    queryFn: ({ signal }) =>
      api.get<EntryDetail>(`/logbook/entries/${encodeURIComponent(ref)}`, undefined, signal),
  });
}

export function useHistory(ref: string) {
  return useQuery({
    queryKey: logbookKeys.history(ref),
    queryFn: ({ signal }) =>
      api.get<EntryHistory>(`/logbook/entries/${encodeURIComponent(ref)}/history`, undefined, signal),
  });
}

export function useNoteValues(ref: string, enabled: boolean) {
  return useQuery({
    queryKey: logbookKeys.note(ref),
    queryFn: ({ signal }) =>
      api.get<NoteValues>(`/logbook/entries/${encodeURIComponent(ref)}/note`, undefined, signal),
    enabled,
    staleTime: 0,
  });
}

export function useDraftValues(ref: string, enabled: boolean) {
  return useQuery({
    queryKey: logbookKeys.draft(ref),
    queryFn: ({ signal }) =>
      api.get<DraftValues>(`/logbook/entries/${encodeURIComponent(ref)}/draft`, undefined, signal),
    enabled,
    staleTime: 0,
  });
}

/** Teams, tags and people for the forms and filters. */
export function useOptions() {
  return useQuery({
    queryKey: logbookKeys.options,
    queryFn: ({ signal }) => api.get<LogbookOptions>("/logbook/options", undefined, signal),
    staleTime: 60_000,
  });
}

export function useProposalDefaults() {
  return useQuery({
    queryKey: logbookKeys.defaults,
    queryFn: ({ signal }) => api.get<ProposalDefaults>("/logbook/proposal-defaults", undefined, signal),
    staleTime: 60_000,
  });
}

export function useTasks() {
  return useQuery({
    queryKey: logbookKeys.tasks,
    queryFn: ({ signal }) => api.get<TaskList>("/logbook/tasks", undefined, signal),
  });
}

export function useImportantDecisions() {
  return useQuery({
    queryKey: logbookKeys.important,
    queryFn: ({ signal }) => api.get<ImportantDecisions>("/logbook/important", undefined, signal),
    staleTime: 60_000,
  });
}

export function usePicker(q: string, supersedable: boolean, exclude: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: logbookKeys.picker(q, supersedable, exclude),
    queryFn: ({ signal }) =>
      api.get<{ items: PickerEntry[] }>(
        "/logbook/picker",
        { q: q || undefined, supersedable: supersedable ? "true" : undefined, exclude },
        signal,
      ),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Sends one write of the Logbook API; afterwards every Logbook query loads again. */
export function useAct() {
  const client = useQueryClient();
  return async <T = void>(method: "post" | "put" | "patch" | "delete", path: string, body?: unknown) => {
    const result =
      method === "delete"
        ? await api.delete<T>(`/logbook${path}`)
        : await api[method]<T>(`/logbook${path}`, body);
    await client.invalidateQueries({ queryKey: logbookKeys.all });
    return result;
  };
}

/** After a write: everything the Logbook shows may have changed. */
function useInvalidate() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: logbookKeys.all });
}

/** A write of the Logbook API; afterwards every Logbook query loads again. */
export function useLogbookMutation<Input, Output = void>(
  method: "post" | "put" | "patch" | "delete",
  path: (input: Input) => string,
  body: (input: Input) => unknown = (input) => input,
) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: Input) =>
      method === "delete" ? api.delete<Output>(path(input)) : api[method]<Output>(path(input), body(input)),
    onSuccess: () => invalidate(),
  });
}

export const useCreateEntry = () =>
  useLogbookMutation<Record<string, unknown>, EntryRef>("post", () => "/logbook/entries");

export const useEditNote = (id: string) =>
  useLogbookMutation<Record<string, unknown>, { revision: number | null }>(
    "put",
    () => `/logbook/entries/${id}/note`,
  );

export const useSaveDraft = (id?: string) =>
  useLogbookMutation<Record<string, unknown>, EntryRef>(id ? "put" : "post", () =>
    id ? `/logbook/proposals/${id}` : "/logbook/proposals",
  );

export function useAdminTags() {
  return useQuery({
    queryKey: logbookKeys.tags,
    queryFn: ({ signal }) => api.get<TagList>("/logbook/admin/tags", undefined, signal),
  });
}

export function useProcessSettings() {
  return useQuery({
    queryKey: logbookKeys.settings,
    queryFn: ({ signal }) => api.get<ProcessSettings>("/logbook/admin/settings", undefined, signal),
  });
}
