import type { AgendaSource } from "../../agenda/source";
import { dateIn } from "../../core/time";
import { emailsOf, tasksOf } from "./sources";

/** A Notion due date (a date, or a date and time) as the person's calendar day. */
function dayOf(due: string, timeZone: string): string {
  return due.length > 10 ? dateIn(new Date(due), timeZone) : due;
}

/** The person's open Notion tasks with a due date until the last day asked for; the rest are on My tasks. */
export const notionAgenda: AgendaSource = {
  id: "notion",
  async read(person, window) {
    const tasks = await tasksOf(person);
    if (tasks.state !== "ok") return { state: tasks.state, items: [], rest: 0 };
    const items = tasks.items.flatMap((task) => {
      const due = task.due ? dayOf(task.due, window.timeZone) : null;
      if (due === null || due > window.until) return [];
      return [
        {
          id: task.id,
          source: "notion" as const,
          kind: "task" as const,
          action: null,
          count: null,
          title: task.title,
          ref: null,
          context: task.source,
          due,
          at: null,
          url: task.url,
          note: null,
        },
      ];
    });
    return { state: "ok", items, rest: tasks.items.length - items.length };
  },
};

/** The person's important unread emails of the last day: they wait without a date. */
export const gmailAgenda: AgendaSource = {
  id: "gmail",
  async read(person) {
    const emails = await emailsOf(person);
    const items = emails.items.map((email) => ({
      id: email.id,
      source: "gmail" as const,
      kind: "email" as const,
      action: null,
      count: null,
      title: email.subject,
      ref: null,
      context: email.from.name ?? email.from.email,
      due: null,
      at: email.receivedAt,
      url: email.url,
      note: email.reason,
    }));
    return { state: emails.state, items, rest: 0 };
  },
};
