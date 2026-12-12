import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import type { AiSettings, AiSettingsUpdate } from "@hub/shared/api/brief";
import type { CheckResult } from "@hub/shared/api/common";
import type { DirectoryStatus } from "@hub/shared/api/directory";
import type { ModuleId, ModuleList } from "@hub/shared/api/modules";
import type { auditListSchema, User, LocalAssignment } from "@hub/shared/api/users";
import { api } from "@/lib/api";

export type Access = "with" | "without" | "all";
export type AuditList = z.infer<typeof auditListSchema>;

export const adminKeys = {
  users: ["users"] as const,
  list: (access: Access, q: string) => ["users", { access, q }] as const,
  directory: ["directory"] as const,
  audit: (limit: number, offset: number) => ["audit", { limit, offset }] as const,
};

/** Everyone the app knows, with their role, teams and where the role came from. */
export function useUsers(access: Access, q: string) {
  return useQuery({
    queryKey: adminKeys.list(access, q),
    queryFn: ({ signal }) => api.get<{ items: User[] }>("/users", { access, q }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useAssignLocal() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: LocalAssignment & { id: string }) =>
      api.put<{ ok: boolean }>(`/users/${id}/access`, body),
    onSuccess: () =>
      Promise.all(
        [adminKeys.users, ["people"], ["audit"]].map((queryKey) => client.invalidateQueries({ queryKey })),
      ),
  });
}

/** Where roles come from, the groups and the last sync. */
export function useDirectory() {
  return useQuery({
    queryKey: adminKeys.directory,
    queryFn: ({ signal }) => api.get<DirectoryStatus>("/directory", undefined, signal),
  });
}

/** Keycloak only: can the service account read every group? */
export function useCheckDirectory() {
  return useMutation({ mutationFn: () => api.post<CheckResult>("/directory/check") });
}

/** Keycloak only: reads the groups now and updates everyone's role and teams. */
export function useSyncDirectory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<CheckResult>("/directory/sync"),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: adminKeys.users }),
        client.invalidateQueries({ queryKey: adminKeys.directory }),
        client.invalidateQueries({ queryKey: ["people"] }),
        client.invalidateQueries({ queryKey: ["audit"] }),
      ]),
  });
}

/** The newest entries first. */
export function useAudit(limit: number, offset: number) {
  return useQuery({
    queryKey: adminKeys.audit(limit, offset),
    queryFn: ({ signal }) => api.get<AuditList>("/audit", { limit, offset }, signal),
    placeholderData: keepPreviousData,
  });
}

export const aiKey = ["ai"] as const;

/** The installation's AI model for the morning brief; never the key. */
export function useAiSettings() {
  return useQuery({
    queryKey: aiKey,
    queryFn: ({ signal }) => api.get<AiSettings>("/ai", undefined, signal),
  });
}

export function useSaveAiSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AiSettingsUpdate) => api.put<AiSettings>("/ai", input),
    onSuccess: async (settings) => {
      client.setQueryData(aiKey, settings);
      await client.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export function useRemoveAiSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete("/ai"),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: aiKey }),
        client.invalidateQueries({ queryKey: ["audit"] }),
      ]),
  });
}

/** Sends the saved model a tiny request. */
export function useCheckAi() {
  return useMutation({ mutationFn: () => api.post<CheckResult>("/ai/check") });
}

/** The modules admins can turn off, with their state. */
export function useModuleStates() {
  return useQuery({
    queryKey: ["modules"] as const,
    queryFn: ({ signal }) => api.get<ModuleList>("/modules", undefined, signal),
  });
}

/** Turns a module on or off for everyone. */
export function useEnableModule() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: ModuleId; enabled: boolean }) =>
      api.put<ModuleList>(`/modules/${id}`, { enabled }),
    onSuccess: async (list) => {
      client.setQueryData(["modules"], list);
      // The sidebar, the overview and the pages follow the active modules in /me.
      await client.invalidateQueries({ queryKey: ["me"] });
    },
  });
}
