import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  History,
  ProjectDetail,
  ProjectList,
  ProjectListQuery,
  ProjectOptions,
  TaskDetail,
  TaskList,
  TaskListQuery,
} from "@hub/shared/api/projects";
import { api } from "@/lib/api";

export const projectKeys = {
  all: ["projects"] as const,
  list: (query: ProjectListQuery) => ["projects", "list", query] as const,
  project: (ref: string) => ["projects", "project", ref] as const,
  tasks: (ref: string, query: TaskListQuery) => ["projects", "tasks", ref, query] as const,
  history: (ref: string) => ["projects", "history", ref] as const,
  task: (ref: string) => ["projects", "task", ref] as const,
  mine: ["projects", "mine"] as const,
  inbox: (query: TaskListQuery) => ["projects", "inbox", query] as const,
  options: ["projects", "options"] as const,
};

const path = (ref: string) => encodeURIComponent(ref);

export function useProjects(query: ProjectListQuery) {
  return useQuery({
    queryKey: projectKeys.list(query),
    queryFn: ({ signal }) => api.get<ProjectList>("/projects", { ...query }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useProject(ref: string) {
  return useQuery({
    queryKey: projectKeys.project(ref),
    queryFn: ({ signal }) => api.get<ProjectDetail>(`/projects/${path(ref)}`, undefined, signal),
  });
}

export function useProjectTasks(ref: string, query: TaskListQuery, enabled = true) {
  return useQuery({
    queryKey: projectKeys.tasks(ref, query),
    queryFn: ({ signal }) => api.get<TaskList>(`/projects/${path(ref)}/tasks`, { ...query }, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useProjectHistory(ref: string, enabled: boolean) {
  return useQuery({
    queryKey: projectKeys.history(ref),
    queryFn: ({ signal }) => api.get<History>(`/projects/${path(ref)}/history`, undefined, signal),
    enabled,
  });
}

export function useTask(ref: string) {
  return useQuery({
    queryKey: projectKeys.task(ref),
    queryFn: ({ signal }) => api.get<TaskDetail>(`/projects/tasks/${path(ref)}`, undefined, signal),
  });
}

/** The signed-in person's open tasks. */
export function useMyProjectTasks() {
  return useQuery({
    queryKey: projectKeys.mine,
    queryFn: ({ signal }) => api.get<TaskList>("/projects/my-tasks", undefined, signal),
  });
}

/** The signed-in person's tasks without a project. */
export function useInboxTasks(query: TaskListQuery) {
  return useQuery({
    queryKey: projectKeys.inbox(query),
    queryFn: ({ signal }) => api.get<TaskList>("/projects/inbox", { ...query }, signal),
    placeholderData: keepPreviousData,
  });
}

/** People and teams for the forms and filters. */
export function useProjectOptions() {
  return useQuery({
    queryKey: projectKeys.options,
    queryFn: ({ signal }) => api.get<ProjectOptions>("/projects/options", undefined, signal),
    staleTime: 60_000,
  });
}

/** A write under /projects; afterwards every projects query loads again. */
export function useProjectAction() {
  const client = useQueryClient();
  return async <T = void>(method: "post" | "put" | "patch", to: string, body?: unknown) => {
    const result = await api[method]<T>(`/projects${to}`, body);
    await client.invalidateQueries({ queryKey: projectKeys.all });
    return result;
  };
}
