import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConnectionList, ConnectStart, Provider } from "@hub/shared/api/connections";
import { api } from "@/lib/api";

export const connectionsQuery = {
  queryKey: ["connections"] as const,
  queryFn: ({ signal }: { signal?: AbortSignal }) =>
    api.get<ConnectionList>("/connections", undefined, signal),
  staleTime: 60_000,
};

/** The person's accounts, and which ones the installation offers. */
export function useConnections() {
  return useQuery(connectionsQuery);
}

/** Sends the browser to the provider's consent page; it comes back to My settings. */
export function useConnect() {
  return useMutation({
    mutationFn: (provider: Provider | "crm" | "crm/follow-ups") =>
      api.post<ConnectStart>(`/connections/${provider}/start`),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}

export function useDisconnect() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (provider: Provider) => api.delete(`/connections/${provider}`),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: connectionsQuery.queryKey });
      void client.invalidateQueries({ queryKey: ["overview"] });
      // Meetings come from the calendar.
      void client.invalidateQueries({ queryKey: ["meetings"] });
    },
  });
}
