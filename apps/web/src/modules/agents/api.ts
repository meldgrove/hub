import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConnectedAppList, OauthDecisionResult, OauthRequest } from "@hub/shared/api/agents";
import { api } from "@/lib/api";

export function useOauthRequest(id: string) {
  return useQuery({
    queryKey: ["oauth-request", id],
    queryFn: ({ signal }) => api.get<OauthRequest>(`/agents/requests/${id}`, undefined, signal),
    enabled: id !== "",
    retry: false,
    staleTime: Infinity,
  });
}

/** Approves or denies an app's sign-in; the answer says where the browser goes next. */
export function useOauthDecision(id: string) {
  return useMutation({
    mutationFn: (approve: boolean) => api.post<OauthDecisionResult>(`/agents/requests/${id}`, { approve }),
  });
}

const appsQuery = {
  queryKey: ["agent-apps"] as const,
  queryFn: ({ signal }: { signal?: AbortSignal }) =>
    api.get<ConnectedAppList>("/agents/apps", undefined, signal),
};

/** The AI apps the person connected, and the address to add in an app. */
export function useConnectedApps() {
  return useQuery(appsQuery);
}

export function useDisconnectApp() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/agents/apps/${id}`),
    onSettled: () => void client.invalidateQueries({ queryKey: appsQuery.queryKey }),
  });
}
