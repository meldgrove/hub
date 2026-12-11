import { plusDays } from "@hub/shared/api/agenda";
import type { AgendaSource } from "../../agenda/source";
import { dateIn, startOfDate } from "../../core/time";
import { openTasksPerMeeting } from "./prep";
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
      waitingFor: null,
      url: email.url,
      note: email.reason,
    }));
    return { state: emails.state, items, rest: 0 };
  },
};

/**
 * The meetings that need the person, from tomorrow until the last day asked
 * for: invitations they have not answered (`action` "answer"), and meetings
 * with open Projects tasks between them and someone invited (`count`).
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
    const later = meetings.items.flatMap((meeting) => {
      const due = meeting.allDay
        ? meeting.start.slice(0, 10)
        : dateIn(new Date(meeting.start), window.timeZone);
      // Google also lists events that began earlier and still run (multi-day ones).
      if (meeting.response === "declined" || !meeting.url || due <= window.today) return [];
      return [{ meeting, due, url: meeting.url }];
    });
    const tasks = await openTasksPerMeeting(
      person.id,
      later.map(({ meeting }) => meeting),
    );
    const items = later.flatMap(({ meeting, due, url }) => {
      const unanswered = meeting.response === "needsAction";
      const open = tasks.get(meeting.id) ?? null;
      if (!unanswered && open === null) return [];
      return [
        {
          id: meeting.id,
          source: "calendar" as const,
          kind: "meeting" as const,
          action: unanswered ? "answer" : null,
          count: open,
          title: meeting.title ?? "",
          ref: null,
          context: null,
          due,
          at: meeting.allDay ? null : new Date(meeting.start).toISOString(),
          waitingFor: null,
          url,
          note: null,
        },
      ];
    });
    return { state: meetings.state, items, rest: 0 };
  },
};
