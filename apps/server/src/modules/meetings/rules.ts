import type { CalendarEntry } from "../connections";

/*
 * The rules of Meetings (docs/meetings.md), as pure functions: which
 * meetings the overview asks about, how a meeting is known in every
 * calendar, and who writes in and deletes a log.
 */

/** How many working days (Monday to Friday) a meeting waits on the overview for its log. */
export const ASK_WORKING_DAYS = 2;
/** How many days back the meetings page offers meetings without a log. */
export const UNLOGGED_DAYS = 14;

/**
 * The meeting's key: its iCalendar UID and its start in the series. It is
 * the same in every invited person's calendar, also when one instance of a
 * series is moved.
 */
export function calendarKeyOf(entry: Pick<CalendarEntry, "id" | "uid" | "originalStart" | "start">): string {
  return `${entry.uid ?? entry.id}|${new Date(entry.originalStart ?? entry.start).toISOString()}`;
}

/** The series of a recurring meeting; null for a single one. */
export function seriesKeyOf(entry: Pick<CalendarEntry, "recurring" | "uid">): string | null {
  return entry.recurring && entry.uid ? entry.uid : null;
}

/**
 * Whether a calendar event is a meeting to log: with someone else, not
 * all day, not declined, and not marked private (those stay out of the Hub).
 */
export function isLoggable(
  entry: Pick<CalendarEntry, "allDay" | "private" | "response" | "attendees">,
): boolean {
  return (
    !entry.allDay &&
    !entry.private &&
    entry.response !== "declined" &&
    entry.attendees.some((attendee) => !attendee.self)
  );
}

const shift = (date: string, days: number) => {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};

/** The date `days` calendar days before `today` (YYYY-MM-DD). */
export const daysBefore = (today: string, days: number) => shift(today, -days);

/**
 * The first date (YYYY-MM-DD) whose meetings the overview still asks about
 * on `today`: `ASK_WORKING_DAYS` working days back. A meeting on Thursday is
 * asked about until Monday; one on Saturday until Tuesday.
 */
export function askSince(today: string): string {
  let date = today;
  for (let left = ASK_WORKING_DAYS; left > 0;) {
    date = shift(date, -1);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return date;
}

/** A log counts as written once it has notes, a transcript, a decision or a task. */
export function isWritten(log: {
  notes: string;
  transcript: boolean;
  decisions: number;
  tasks: number;
}): boolean {
  return log.notes.trim() !== "" || log.transcript || log.decisions > 0 || log.tasks > 0;
}

/** Who writes in a log: whoever started it, and the meeting's people of the Hub. */
export function canEditLog(
  personId: string,
  log: { createdBy: string; attendeeIds: readonly (string | null)[] },
): boolean {
  return log.createdBy === personId || log.attendeeIds.includes(personId);
}

/** Who deletes a log: whoever started it, and admins. */
export function canDeleteLog(
  who: { personId: string; isAdmin: boolean },
  log: { createdBy: string },
): boolean {
  return who.isAdmin || log.createdBy === who.personId;
}

/** The domain of an email address, lowercase. */
export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/** The same time `months` months earlier, on the month's last day when it is shorter (31 March → 28 February). */
export function monthsBefore(now: Date, months: number): Date {
  const limit = new Date(now);
  limit.setUTCDate(1);
  limit.setUTCMonth(limit.getUTCMonth() - months);
  const last = new Date(Date.UTC(limit.getUTCFullYear(), limit.getUTCMonth() + 1, 0)).getUTCDate();
  limit.setUTCDate(Math.min(now.getUTCDate(), last));
  return limit;
}
