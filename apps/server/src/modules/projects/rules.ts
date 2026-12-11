import { AI_CHANGES_PER_HOUR, type HistoryAction } from "@hub/shared/api/projects";
import type { Change } from "./schema";

/*
 * Who may change what, and what undoing a change does: pure functions, so
 * the commands (commands.ts) check them again under a row lock and the
 * pages show only what the viewer may do.
 */

/** Who makes a change: a person in the Hub, or their AI app (`app`) for them. */
export type Changer = { personId: string; isAdmin: boolean; app: string | null };

export type ProjectAccess = { ownerId: string; memberIds: readonly string[] };

/**
 * Every member sees every project. Its owner, its members and admins change
 * the project and its tasks.
 */
export function canEditProject(who: Pick<Changer, "personId" | "isAdmin">, project: ProjectAccess): boolean {
  return who.isAdmin || project.ownerId === who.personId || project.memberIds.includes(who.personId);
}

/** Who a task concerns: its project (null in the inbox), assignee and creator. */
export type TaskAccess = { projectId: string | null; assigneeId: string | null; createdBy: string };

/**
 * Everyone sees the tasks of projects. A task in the inbox (no project) only
 * its assignee and the person who created it, admins included.
 */
export function canSeeTask(who: Pick<Changer, "personId">, task: TaskAccess): boolean {
  return task.projectId !== null || task.assigneeId === who.personId || task.createdBy === who.personId;
}

/**
 * Whether a task is still open: not done, not archived, and in the inbox or
 * in a project that is not done. My tasks, the agenda, meeting prep and
 * Meetings count only these (`openTask` in queries.ts is the same rule in SQL).
 */
export function isOpenTask(task: {
  status: string;
  archived: boolean;
  /** Its project's status; null in the inbox. */
  projectStatus: string | null;
}): boolean {
  return task.status !== "done" && !task.archived && task.projectStatus !== "done";
}

/**
 * A task: whoever may change its project, and its assignee. In the inbox
 * (`project` null): its assignee and its creator.
 */
export function canEditTask(
  who: Pick<Changer, "personId" | "isAdmin">,
  project: ProjectAccess | null,
  task: { assigneeId: string | null; createdBy: string },
): boolean {
  if (!project) return task.assigneeId === who.personId || task.createdBy === who.personId;
  return canEditProject(who, project) || task.assigneeId === who.personId;
}

/** Whether an AI app may make one more change for its person, who made `madeLastHour` so far. */
export const withinAiLimit = (madeLastHour: number) => madeLastHour < AI_CHANGES_PER_HOUR;

/** Equal as stored values (texts, ids, dates, sorted lists). */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** The fields of `next` whose values differ from `current`, with both values. */
export function changesOf<T extends Record<string, unknown>>(
  current: T,
  next: Partial<T>,
): Record<string, Change> {
  const changes: Record<string, Change> = {};
  for (const [field, value] of Object.entries(next)) {
    if (value === undefined) continue;
    if (!sameValue(current[field], value)) changes[field] = { from: current[field] ?? null, to: value };
  }
  return changes;
}

/** What undoing a change does. */
export type UndoPlan =
  | { kind: "set_fields"; fields: Record<string, unknown> }
  | { kind: "archive" }
  | { kind: "restore" }
  | { kind: "hide_comment" };

/** The state undo depends on: the task now, and the comment a change added. */
export type UndoState = {
  task: { archived: boolean; values: Record<string, unknown> } | null;
  comment: { hidden: boolean } | null;
};

export const UNDOABLE: readonly HistoryAction[] = [
  "task.created",
  "task.updated",
  "task.archived",
  "task.restored",
  "comment.added",
];

/**
 * How to revert a change, or why it cannot be: a new task is archived, an
 * archived one restored, a comment hidden, and changed fields get their
 * values back, but only while nobody changed them since.
 */
export function undoPlan(
  event: { action: HistoryAction; changes: Record<string, Change>; undone: boolean },
  state: UndoState,
): UndoPlan | { refused: string } {
  if (event.undone) return { refused: "This change was already undone" };
  if (!UNDOABLE.includes(event.action) || !state.task) return { refused: "This change cannot be undone" };
  const task = state.task;
  switch (event.action) {
    case "task.created":
    case "task.restored":
      return task.archived ? { refused: "The task is already archived" } : { kind: "archive" };
    case "task.archived":
      return task.archived ? { kind: "restore" } : { refused: "The task is not archived" };
    case "comment.added":
      if (!state.comment || state.comment.hidden) return { refused: "The comment is already hidden" };
      return { kind: "hide_comment" };
    default: {
      if (task.archived) return { refused: "Restore the task first" };
      const entries = Object.entries(event.changes);
      if (entries.length === 0) return { refused: "This change cannot be undone" };
      const changedSince = entries.some(([field, change]) => !sameValue(task.values[field], change.to));
      if (changedSince) return { refused: "The task changed since. Change it by hand." };
      return { kind: "set_fields", fields: Object.fromEntries(entries.map(([field, c]) => [field, c.from])) };
    }
  }
}
