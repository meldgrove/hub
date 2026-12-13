import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { GitSettings, GitSource } from "@hub/shared/api/handbook/git";
import type { AdminSpace } from "@hub/shared/api/handbook/spaces";
import { api } from "../api";

/** Refreshes the admins' list and the space after a change to its repository or sync. */
function useRefreshGitSpace() {
  const client = useQueryClient();
  return (slug: string) =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["handbook", "admin", "spaces"] }),
      client.invalidateQueries({ queryKey: ["handbook", "space", slug], exact: true }),
    ]);
}

/** Asks for a sync of a space from GitHub now (its owners and admins); the worker runs it within a minute. */
export function useSyncSpace() {
  const refresh = useRefreshGitSpace();
  return useMutation({
    mutationFn: (slug: string) => api.post<GitSource>(`/spaces/${encodeURIComponent(slug)}/git/sync`),
    onSettled: (_result, _error, slug) => refresh(slug),
  });
}

/** Changes the repository, folder and filters of a space from GitHub (superadmins). */
export function useSetGitSettings() {
  const refresh = useRefreshGitSpace();
  return useMutation({
    mutationFn: (input: { slug: string; settings: GitSettings }) =>
      api.put<AdminSpace>(`/spaces/${encodeURIComponent(input.slug)}/git`, input.settings),
    onSettled: (_result, _error, input) => refresh(input.slug),
  });
}

/** While a sync is due, a list or space asks again every 10 seconds, so its state and pages follow. */
export const SYNC_POLL_MS = 10_000;

/** How often to ask for a space again: every few seconds while a sync is due (archived spaces do not sync). */
export function syncPoll(source: GitSource | null | undefined, archived = false): number | false {
  return source?.syncRequestedAt && !archived ? SYNC_POLL_MS : false;
}
