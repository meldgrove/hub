import { formatTaskRef } from "@hub/shared/api/projects";
import type { AgendaSource } from "../../agenda/source";
import { getDb } from "../../db/client";
import { myTasks } from "./queries";

/** The person's open tasks with a due date until the last day asked for; the rest are on My tasks. */
export const projectsAgenda: AgendaSource = {
  id: "projects",
  async read(person, window) {
    const tasks = await myTasks(getDb(), person.id);
    const due = tasks.filter((task) => task.dueDate !== null && task.dueDate <= window.until);
    const items = due.map((task) => {
      const ref = formatTaskRef(task.number);
      return {
        id: task.id,
        source: "projects" as const,
        kind: "task" as const,
        action: null,
        count: null,
        title: task.title,
        ref,
        context: task.project.name,
        due: task.dueDate,
        at: null,
        url: `/projects/tasks/${ref}`,
        note: null,
      };
    });
    return { state: "ok", items, rest: tasks.length - due.length };
  },
};
