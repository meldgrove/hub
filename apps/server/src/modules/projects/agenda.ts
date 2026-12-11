import { formatTaskRef, type TaskSummary } from "@hub/shared/api/projects";
import type { AgendaItem } from "@hub/shared/api/agenda";
import type { AgendaSource } from "../../agenda/source";
import { getDb } from "../../db/client";
import { myTasks, tasksWaitingFor } from "./queries";

function itemOf(task: TaskSummary, kind: "task" | "waiting"): AgendaItem {
  const ref = formatTaskRef(task.number);
  return {
    id: task.id,
    source: "projects",
    kind,
    action: null,
    count: null,
    title: task.title,
    ref,
    context: task.project?.name ?? null,
    due: task.dueDate,
    at: null,
    waitingFor: kind === "waiting" ? (task.assignee?.name ?? null) : null,
    url: `/projects/tasks/${ref}`,
    note: null,
  };
}

/**
 * The person's open tasks with a due date until the last day asked for (the
 * rest are on My tasks), and the tasks they gave others that are due by then.
 */
export const projectsAgenda: AgendaSource = {
  id: "projects",
  async read(person, window) {
    const [tasks, given] = await Promise.all([
      myTasks(getDb(), person.id),
      tasksWaitingFor(getDb(), person.id),
    ]);
    const due = tasks.filter((task) => task.dueDate !== null && task.dueDate <= window.until);
    const waiting = given.filter((task) => task.dueDate !== null && task.dueDate <= window.until);
    return {
      state: "ok",
      items: [...due.map((task) => itemOf(task, "task")), ...waiting.map((task) => itemOf(task, "waiting"))],
      rest: tasks.length - due.length,
    };
  },
};
