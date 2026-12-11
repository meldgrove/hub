import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AdminSpace,
  AdminSpaceList,
  SpaceAccessInput,
  SpaceCollectionInput,
  SpaceCreateInput,
  SpaceMember,
} from "@hub/shared/api/handbook/spaces";
import type { SpaceRole } from "@hub/shared/handbook/roles";
import { api } from "../api";
import { SYNC_POLL_MS, syncPoll } from "../git/api";

export const adminKeys = {
  spaces: ["handbook", "admin", "spaces"] as const,
};

/**
 * Every space with its access and owners, also those the admin does not
 * read, and the teams to choose from. While a space from GitHub waits for a
 * sync, the list asks again every few seconds.
 */
export function useAdminSpaces() {
  return useQuery({
    queryKey: adminKeys.spaces,
    queryFn: ({ signal }) => api.get<AdminSpaceList>("/admin/spaces", undefined, signal),
    refetchInterval: (query) =>
      query.state.data?.items.some((space) => syncPoll(space.git, space.archived) !== false)
        ? SYNC_POLL_MS
        : false,
  });
}

/** Refreshes every list of spaces and the spaces themselves. */
function useRefreshSpaces() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: adminKeys.spaces }),
      client.invalidateQueries({ queryKey: ["handbook", "spaces"] }),
      client.invalidateQueries({ queryKey: ["handbook", "space"] }),
    ]);
}

export function useCreateSpace() {
  const refresh = useRefreshSpaces();
  return useMutation({
    mutationFn: (input: SpaceCreateInput) => api.post<AdminSpace>("/spaces", input),
    onSettled: refresh,
  });
}

export function useArchiveSpace() {
  const refresh = useRefreshSpaces();
  return useMutation({
    mutationFn: (input: { slug: string; archive: boolean }) =>
      api.post<AdminSpace>(
        `/spaces/${encodeURIComponent(input.slug)}/${input.archive ? "archive" : "unarchive"}`,
      ),
    onSettled: refresh,
  });
}

/** Who reads a space: everyone, or chosen teams. */
export function useSetAccess() {
  const refresh = useRefreshSpaces();
  return useMutation({
    mutationFn: (input: { slug: string; access: SpaceAccessInput }) =>
      api.put<AdminSpace>(`/spaces/${encodeURIComponent(input.slug)}/access`, input.access),
    onSettled: refresh,
  });
}

/** A space's name for bots: the collection bots ask for its pages with. */
export function useSetCollection() {
  const refresh = useRefreshSpaces();
  return useMutation({
    mutationFn: (input: { slug: string; collection: SpaceCollectionInput["collection"] }) =>
      api.put<AdminSpace>(`/spaces/${encodeURIComponent(input.slug)}/collection`, {
        collection: input.collection,
      } satisfies SpaceCollectionInput),
    onSettled: refresh,
  });
}

/**
 * Makes these people the space's owners: adds the new ones, removes those
 * no longer chosen (they stop being owners or editors of the space).
 */
export function useSetOwners() {
  const refresh = useRefreshSpaces();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { slug: string; before: string[]; after: string[] }) => {
      const path = `/spaces/${encodeURIComponent(input.slug)}/members`;
      for (const id of input.after.filter((id) => !input.before.includes(id))) {
        await api.put<{ items: SpaceMember[] }>(`${path}/${id}`, { role: "owner" satisfies SpaceRole });
      }
      for (const id of input.before.filter((id) => !input.after.includes(id))) {
        await api.delete<{ items: SpaceMember[] }>(`${path}/${id}`);
      }
    },
    onSettled: (_result, _error, input) =>
      Promise.all([refresh(), client.invalidateQueries({ queryKey: ["handbook", "space", input.slug] })]),
  });
}
