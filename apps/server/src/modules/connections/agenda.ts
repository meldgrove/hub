import { plusDays } from "@hub/shared/api/agenda";
import type { AgendaSource } from "../../agenda/source";
import { dateIn, startOfDate } from "../../core/time";
import { calendarOf, emailsOf, tasksOf } from "./sources";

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
    // With no readable task database we cannot tell whether anything is due.
    if (!tasks.sources) return { state: "unavailable", items: [], rest: 0 };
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
          waitingFor: null,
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
      id: email.threadId,
      source: "gmail" as const,
      kind: "email" as const,
      action: null,
      count: null,
      title: email.subject,
      ref: null,
      context: email.from.name ?? email.from.email,
      due: null,
      at: email.receivedAt,
      waitingFor: null,
      url: email.url,
      note: email.reason,
    }));
    return { state: emails.state, items, rest: 0, revision: emails.revision };
  },
};

/**
 * The meetings that need the person, from tomorrow until the last day asked
 * for: invitations they have not answered.
 * Today's are in the Meetings card.
 */
export const calendarAgenda: AgendaSource = {
  id: "calendar",
  async read(person, window) {
    if (window.until <= window.today) return { state: "ok", items: [], rest: 0 };
    const meetings = await calendarOf(person, {
      start: startOfDate(plusDays(window.today, 1), window.timeZone),
      end: startOfDate(plusDays(window.until, 1), window.timeZone),
      timeZone: window.timeZone,
    });
    const items = meetings.items.flatMap((meeting) => {
      const due = meeting.allDay
        ? meeting.start.slice(0, 10)
        : dateIn(new Date(meeting.start), window.timeZone);
      // Google also lists events that began earlier and still run (multi-day ones).
      if (meeting.response !== "needsAction" || !meeting.url || due <= window.today) return [];
      return [
        {
          id: meeting.id,
          source: "calendar" as const,
          kind: "meeting" as const,
          action: "answer",
          count: null,
          title: meeting.title ?? "",
          ref: null,
          context: null,
          due,
          at: meeting.allDay ? null : new Date(meeting.start).toISOString(),
          waitingFor: null,
          url: meeting.url,
          note: null,
        },
      ];
    });
    return { state: meetings.state, items, rest: 0 };
  },
};
