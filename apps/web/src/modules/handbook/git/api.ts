import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { GitSettings, GitSource } from "@hub/shared/api/handbook/git";
import type { AdminSpace } from "@hub/shared/api/handbook/spaces";
import { api } from "../api";
import { refreshHandbook } from "../page/queries";

/** Asks for a sync of a space from GitHub now (its owners and admins); the worker runs it within a minute. */
export function useSyncSpace() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (slug: string) => api.post<GitSource>(`/spaces/${encodeURIComponent(slug)}/git/sync`),
    onSettled: () => refreshHandbook(client),
  });
}

/** Changes the repository, folder and filters of a space from GitHub (superadmins). */
export function useSetGitSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { slug: string; settings: GitSettings }) =>
      api.put<AdminSpace>(`/spaces/${encodeURIComponent(input.slug)}/git`, input.settings),
    onSettled: () => refreshHandbook(client),
  });
}

/** While a sync is due, a list or space asks again every 10 seconds, so its state and pages follow. */
export const SYNC_POLL_MS = 10_000;

/** How often to ask for a space again: every few seconds while a sync is due (archived spaces do not sync). */
export function syncPoll(source: GitSource | null | undefined, archived = false): number | false {
  return source?.syncRequestedAt && !archived ? SYNC_POLL_MS : false;
}
