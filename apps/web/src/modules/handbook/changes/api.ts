import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import type {
  ChangeSet,
  ChangeSetItem,
  ChangeSetPage,
  ChangeSetSummary,
  mergeConflictsSchema,
  revertResultSchema,
} from "@hub/shared/api/handbook/changes";
import type { ErrorBody } from "@hub/shared/api/common";
import { send } from "@/lib/api";
import { api, ApiError, apiUrl } from "../api";

export type ChangeSetFilters = {
  status: "active" | "open" | "in_review" | "merged" | "closed" | "all";
  space?: string;
  mine?: boolean;
};

export type MergeConflicts = z.infer<typeof mergeConflictsSchema>["conflicts"];
export type RevertResult = z.infer<typeof revertResultSchema>;

/** A 409 `merge_conflicts` answer: the pages whose live version changed in overlapping ways. */
export class MergeConflictError extends ApiError {
  constructor(
    message: string,
    readonly conflicts: MergeConflicts,
  ) {
    super(409, "merge_conflicts", message);
    this.name = "MergeConflictError";
  }
}

export const changeSetKeys = {
  all: ["handbook", "change-sets"] as const,
  list: (filters: ChangeSetFilters) => ["handbook", "change-sets", "list", filters] as const,
  detail: (number: number) => ["handbook", "change-sets", "detail", number] as const,
  /** With the item's version: an open diff always shows the change the page lists and merges. */
  page: (number: number, { pageId, version }: ChangeSetItem) =>
    ["handbook", "change-sets", "detail", number, "page", pageId, version] as const,
};

export function useChangeSets(filters: ChangeSetFilters) {
  return useQuery({
    queryKey: changeSetKeys.list(filters),
    queryFn: ({ signal }) =>
      api.get<{ items: ChangeSetSummary[] }>(
        "/change-sets",
        { status: filters.status, space: filters.space, mine: filters.mine ? "true" : undefined },
        signal,
      ),
  });
}

export function useChangeSet(number: number) {
  return useQuery({
    queryKey: changeSetKeys.detail(number),
    queryFn: ({ signal }) => api.get<ChangeSet>(`/change-sets/${number}`, undefined, signal),
  });
}

export function useChangeSetPage(number: number, item: ChangeSetItem) {
  return useQuery({
    queryKey: changeSetKeys.page(number, item),
    queryFn: ({ signal }) =>
      api.get<ChangeSetPage>(`/change-sets/${number}/pages/${item.pageId}`, undefined, signal),
  });
}

type IsOwn = (item: ChangeSetItem) => boolean;

/** The changes a person has seen, after they changed a page themselves: `saved` is the answer to that. */
export function withOwnChange(seen: ChangeSetItem[], saved: ChangeSet, isOwn: IsOwn): ChangeSetItem[] {
  return [...seen.filter((item) => !isOwn(item)), ...saved.items.filter(isOwn)];
}

/**
 * Puts the person's own save into the change set as they last saw it, so
 * that its page asks for another look only at what others changed.
 */
export function keepOwnChange(client: QueryClient, saved: ChangeSet, isOwn: IsOwn) {
  client.setQueryData<ChangeSet>(
    changeSetKeys.detail(saved.number),
    (seen) => seen && { ...seen, items: withOwnChange(seen.items, saved, isOwn) },
  );
}

/**
 * Merges a change set. A 409 `merge_conflicts` carries the conflicting
 * pages next to the error, which the shared client leaves out, so this
 * request reads the body itself.
 */
export async function mergeChangeSet(number: number, itemsVersion: string): Promise<ChangeSet> {
  const response = await send(apiUrl(`/change-sets/${number}/merge`), {
    method: "POST",
    credentials: "same-origin",
    headers: { accept: "application/json", "content-type": "application/json" },
    // The changes the editor saw: the merge fails if the pages changed since.
    body: JSON.stringify({ itemsVersion }),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (response.ok) return body as ChangeSet;
  const error = (body as Partial<ErrorBody> | null)?.error;
  const message = error?.message ?? `Request failed (${response.status})`;
  if (response.status === 409 && error?.code === "merge_conflicts") {
    const conflicts = (body as { conflicts?: MergeConflicts }).conflicts ?? [];
    throw new MergeConflictError(message, conflicts);
  }
  throw new ApiError(response.status, error?.code ?? "internal_error", message, error?.fields);
}

/**
 * Runs a change set action and refreshes everything it may have changed:
 * change sets (lists, this page, the editor's), pages (by id and by path),
 * spaces (counts, trees) and the recent feed.
 */
export function useChangeSetAction<TInput, TResult>(run: (input: TInput) => Promise<TResult>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      Promise.all(
        [
          changeSetKeys.all,
          ["handbook", "change-set"],
          ["handbook", "page"],
          ["handbook", "page-by-path"],
          ["handbook", "spaces"],
          ["handbook", "space"],
          ["handbook", "recent"],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  });
}

export const changeSetApi = {
  update: (number: number, input: { title?: string; description?: string }) =>
    api.patch<ChangeSet>(`/change-sets/${number}`, input),
  submit: (number: number, note?: string) => api.post<ChangeSet>(`/change-sets/${number}/submit`, { note }),
  requestChanges: (number: number, body: string) =>
    api.post<ChangeSet>(`/change-sets/${number}/request-changes`, { body }),
  close: (number: number) => api.post<ChangeSet>(`/change-sets/${number}/close`),
  reopen: (number: number) => api.post<ChangeSet>(`/change-sets/${number}/reopen`),
  revert: (number: number) => api.post<RevertResult>(`/change-sets/${number}/revert`),
  comment: (number: number, body: string) => api.post<ChangeSet>(`/change-sets/${number}/comments`, { body }),
  rebase: (number: number, pageId: string) =>
    api.post<ChangeSet>(`/change-sets/${number}/pages/${pageId}/rebase`),
  undo: (number: number, pageId: string) => api.delete<ChangeSet>(`/change-sets/${number}/pages/${pageId}`),
};
