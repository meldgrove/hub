import { useQuery } from "@tanstack/react-query";
import type { ApplicationLink } from "@meldgrove/ui/app-frame";
import type { SwitchStatus } from "@hub/shared/api/switcher";
import { useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";

// A separate, non-blocking request. Never fall back to a cached link on a
// failed or paused check, across people, or when returning to the app.
export function useSwitcher(app: "crm" | "event" = "crm") {
  const id = useMe().id;
  return useQuery({
    queryKey: ["app-switch", id, app],
    queryFn: ({ signal }) => api.get<SwitchStatus>("/switcher?app=" + app, undefined, signal),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => (query.state.data?.connected ? 30_000 : false),
  });
}
export function useApplications(): ApplicationLink[] {
  const crm = useSwitcher(),
    event = useSwitcher("event");
  return [crm, event].flatMap((query) => {
    const target = query.isSuccess && query.fetchStatus === "idle" ? query.data.target : null;
    return target ? [{ id: target.id, name: target.label, origin: target.href }] : [];
  });
}
