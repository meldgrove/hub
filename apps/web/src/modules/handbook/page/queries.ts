import { keepPreviousData, type QueryClient } from "@tanstack/react-query";
import {
  CHANGE_SETS_MAX,
  type ChangeSet,
  type ChangeSetPage,
  type ChangeSetSummary,
} from "@hub/shared/api/handbook/changes";
import type {
  Draft,
  Page,
  PageFoundList,
  PageSummary,
  Revision,
  RevisionList,
  recentChangeSchema,
} from "@hub/shared/api/handbook/pages";
import type { Space, SpaceMember, SpaceSummary } from "@hub/shared/api/handbook/spaces";
import type { z } from "zod";
import { api } from "../api";

/** Queries of spaces and pages, shared by the content modules and the editor. */

export type RecentChange = z.infer<typeof recentChangeSchema>;

/**
 * After any change in the Handbook. A page shows in many places (its space's tree, recent
 * changes, change sets, tags), so everything reads again: what is on screen now, the rest when
 * it is opened.
 */
export const refreshHandbook = (client: QueryClient) => client.invalidateQueries({ queryKey: ["handbook"] });

/** The spaces the person reads. */
export const spacesQuery = {
  queryKey: ["handbook", "spaces"] as const,
  queryFn: () => api.get<{ items: SpaceSummary[] }>("/spaces"),
  staleTime: 60_000,
};

/** Owners and editors review the change sets of a space. Archived ones and those from GitHub have none. */
export const reviewsIn = (space: SpaceSummary) =>
  space.myRole !== null && !space.archived && space.source === "pages";

export const spaceQuery = (space: string) => ({
  queryKey: ["handbook", "space", space] as const,
  queryFn: () => api.get<Space>(`/spaces/${encodeURIComponent(space)}`),
  staleTime: 30_000,
});

export const treeQuery = (space: string) => ({
  queryKey: ["handbook", "space", space, "tree"] as const,
  queryFn: () => api.get<{ items: PageSummary[] }>(`/spaces/${encodeURIComponent(space)}/tree`),
});

export const membersQuery = (space: string) => ({
  queryKey: ["handbook", "space", space, "members"] as const,
  queryFn: () => api.get<{ items: SpaceMember[] }>(`/spaces/${encodeURIComponent(space)}/members`),
});

export const trashQuery = (space: string) => ({
  queryKey: ["handbook", "space", space, "trash"] as const,
  queryFn: () =>
    api.get<{ items: (PageSummary & { deletedAt: string; deletedBy: { name: string } | null })[] }>(
      `/spaces/${encodeURIComponent(space)}/trash`,
    ),
});

export const pageQuery = (id: string) => ({
  queryKey: ["handbook", "page", id] as const,
  queryFn: () => api.get<Page>(`/pages/${id}`),
});

export const pageByPathQuery = (space: string, path: string) => ({
  queryKey: ["handbook", "page-by-path", space, path] as const,
  queryFn: () => api.get<Page>(`/spaces/${encodeURIComponent(space)}/pages/by-path`, { path }),
});

export const draftQuery = (id: string) => ({
  queryKey: ["handbook", "page", id, "draft"] as const,
  queryFn: () => api.get<Draft>(`/pages/${id}/draft`),
  staleTime: 0,
});

export const revisionsQuery = (id: string, limit: number, offset: number) => ({
  queryKey: ["handbook", "page", id, "revisions", { limit, offset }] as const,
  queryFn: () => api.get<RevisionList>(`/pages/${id}/revisions`, { limit, offset }),
  placeholderData: keepPreviousData,
});

export const revisionQuery = (id: string, number: number) => ({
  queryKey: ["handbook", "page", id, "revision", number] as const,
  queryFn: () => api.get<Revision>(`/pages/${id}/revisions/${number}`),
});

export const recentQuery = (space?: string, limit = 15) => ({
  queryKey: ["handbook", "recent", space ?? null, limit] as const,
  queryFn: () => api.get<{ items: RecentChange[] }>("/recent", { space, limit }),
});

/** Pages for a link, by words in their title or path (the editors' link pickers). */
export const findPagesQuery = (params: { q: string; space?: string; limit?: number }) => ({
  queryKey: ["handbook", "find-pages", params] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PageFoundList>("/pages", params, signal),
  placeholderData: keepPreviousData,
});

export const changeSetQuery = (number: number) => ({
  queryKey: ["handbook", "change-set", number] as const,
  queryFn: () => api.get<ChangeSet>(`/change-sets/${number}`),
});

export const changeSetPageQuery = (number: number, pageId: string) => ({
  queryKey: ["handbook", "change-set", number, "page", pageId] as const,
  queryFn: () => api.get<ChangeSetPage>(`/change-sets/${number}/pages/${pageId}`),
  staleTime: 0,
});

/** The newest change sets; `review`: only those that wait for this person's review. */
export const changeSetListQuery = (params: { mine?: boolean; review?: boolean }) => ({
  queryKey: ["handbook", "change-sets", params] as const,
  queryFn: () =>
    api.get<{ items: ChangeSetSummary[] }>("/change-sets", {
      mine: params.mine ? "true" : undefined,
      review: params.review ? "true" : undefined,
      limit: params.review ? CHANGE_SETS_MAX : undefined,
    }),
});
