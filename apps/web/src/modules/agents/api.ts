import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ActivityList,
  ConnectedAppList,
  OauthDecision,
  OauthDecisionResult,
  OauthRequest,
  ServiceToken,
  ServiceTokenCreate,
  ServiceTokenCreated,
  ServiceTokenList,
} from "@hub/shared/api/agents";
import { api } from "@/lib/api";

const requestsKey = ["oauth-request"] as const;

export function useOauthRequest(id: string) {
  return useQuery({
    queryKey: [...requestsKey, id],
    // Encoded: the id comes from the page address, and "../" would reach another API path.
    queryFn: ({ signal }) =>
      api.get<OauthRequest>(`/agents/requests/${encodeURIComponent(id)}`, undefined, signal),
    enabled: id !== "",
    retry: false,
    staleTime: Infinity,
  });
}

/** Approves or denies an app's sign-in; the answer says where the browser goes next. */
export function useOauthDecision(id: string) {
  return useMutation({
    mutationFn: (decision: OauthDecision) =>
      api.post<OauthDecisionResult>(`/agents/requests/${encodeURIComponent(id)}`, decision),
  });
}

const appsQuery = {
  queryKey: ["agent-apps"] as const,
  queryFn: ({ signal }: { signal?: AbortSignal }) =>
    api.get<ConnectedAppList>("/agents/apps", undefined, signal),
};

/**
 * For other modules: reads the connected AI apps and every sign-in request
 * again, when what an app may reach changed.
 */
export function refreshAiApps(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: appsQuery.queryKey }),
    client.invalidateQueries({ queryKey: requestsKey }),
  ]);
}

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

const tokensQuery = {
  queryKey: ["service-tokens"] as const,
  queryFn: ({ signal }: { signal?: AbortSignal }) =>
    api.get<ServiceTokenList>("/agents/service-tokens", undefined, signal),
};

/** The service tokens of bots (superadmins), and the address bots search. */
export function useServiceTokens() {
  return useQuery(tokensQuery);
}

/** Creates a service token; the answer holds its secret, the only time it is shown. */
export function useCreateServiceToken() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ServiceTokenCreate) => api.post<ServiceTokenCreated>("/agents/service-tokens", input),
    onSettled: () => void client.invalidateQueries({ queryKey: tokensQuery.queryKey }),
  });
}

/** Replaces the teams of a token. */
export function useServiceTokenTeams() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; teamIds: string[] }) =>
      api.put<ServiceToken>(`/agents/service-tokens/${input.id}/teams`, { teamIds: input.teamIds }),
    onSettled: () => void client.invalidateQueries({ queryKey: tokensQuery.queryKey }),
  });
}

export function useRevokeServiceToken() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/agents/service-tokens/${id}`),
    onSettled: () => void client.invalidateQueries({ queryKey: tokensQuery.queryKey }),
  });
}

/** What AI apps and bots asked (superadmins); `q` finds words in the person, bot, app or query. */
export function useActivity(q: string, limit: number, offset: number) {
  return useQuery({
    queryKey: ["agent-activity", q, limit, offset],
    queryFn: ({ signal }) => api.get<ActivityList>("/agents/activity", { limit, offset, q }, signal),
    placeholderData: keepPreviousData,
  });
}
