import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BriefPreferencesUpdate, BriefSettings, BriefState } from "@hub/shared/api/brief";
import { api } from "@/lib/api";

/** Under "overview": a time-zone change fetches it again. */
export const briefKey = ["overview", "brief"] as const;
const settingsKey = ["overview", "brief-settings"] as const;

/**
 * How often to ask again: every few seconds while the brief is being written,
 * every minute while the worker may still write it (or try again).
 */
export function briefRefetchInterval(state: BriefState["state"] | undefined): number | false {
  if (state === "writing") return 3_000;
  if (state === "scheduled" || state === "failed") return 60_000;
  return false;
}

/** Today's brief. */
export function useBrief() {
  return useQuery({
    queryKey: briefKey,
    queryFn: ({ signal }) => api.get<BriefState>("/brief", undefined, signal),
    staleTime: 60_000,
    refetchInterval: (query) => briefRefetchInterval(query.state.data?.state),
  });
}

/** Writes today's brief now, or again. */
export function useWriteBrief() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<BriefState>("/brief"),
    onSuccess: (state) => client.setQueryData(briefKey, state),
  });
}

export function useBriefSettings() {
  return useQuery({
    queryKey: settingsKey,
    queryFn: ({ signal }) => api.get<BriefSettings>("/brief/settings", undefined, signal),
  });
}

export function useSaveBriefSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (preferences: BriefPreferencesUpdate) =>
      api.put<BriefSettings>("/brief/settings", preferences),
    onSuccess: async (settings) => {
      client.setQueryData(settingsKey, settings);
      await Promise.all([
        client.invalidateQueries({ queryKey: briefKey }),
        client.invalidateQueries({ queryKey: ["overview", "agenda", "gmail"] }),
      ]);
    },
  });
}
