import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BriefPreferences, BriefSettings, BriefState } from "@hub/shared/api/brief";
import { api } from "@/lib/api";

/** Under "overview": a time-zone change fetches it again. */
export const briefKey = ["overview", "brief"] as const;
const settingsKey = ["brief-settings"] as const;

/** Today's brief; asks again every few seconds while it is being written. */
export function useBrief() {
  return useQuery({
    queryKey: briefKey,
    queryFn: ({ signal }) => api.get<BriefState>("/brief", undefined, signal),
    staleTime: 60_000,
    refetchInterval: (query) => (query.state.data?.state === "writing" ? 3_000 : false),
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
    mutationFn: (preferences: BriefPreferences) => api.put<BriefSettings>("/brief/settings", preferences),
    onSuccess: async (settings) => {
      client.setQueryData(settingsKey, settings);
      await client.invalidateQueries({ queryKey: briefKey });
    },
  });
}
