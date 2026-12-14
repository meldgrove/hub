import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type {
  MeetingSeries,
  MeetingsOverview,
  OpenMeeting,
  SeriesReminder,
  UnloggedList,
} from "@hub/shared/api/meetings";
import type { SourceState } from "@hub/shared/api/overview";
import { moduleActive } from "../../core/modules";
import { dayBounds, startOfDate, zoneOrUtc } from "../../core/time";
import type { DbOrTx } from "../../db/client";
import { users } from "../../db/schema";
import { AppError, conflict, notFound } from "../../http/errors";
import { calendarEventOf, calendarOf, type CalendarEvent, type Person } from "../connections";
import { skipMeeting, startLog, type Writer } from "./commands";
import {
  askSince,
  calendarKeyOf,
  daysBefore,
  isLoggable,
  isWritten,
  seriesKeyOf,
  UNLOGGED_DAYS,
} from "./rules";
import { internalDomains } from "./settings";
import {
  meetingDecisions,
  meetingDismissals,
  meetingDrafts,
  meetingReminders,
  meetings,
  meetingSkips,
} from "./schema";

/*
 * Meetings from the person's calendar (Connections): which ones wait for
 * their log, personal reminders, and logs started from them.
 */

/** What the Hub knows about calendar meetings: their logs and the "Don't log" choices. */
async function knownMeetings(db: DbOrTx, keys: string[]) {
  if (keys.length === 0)
    return {
      logs: new Map<string, { id: string; written: boolean; draft: boolean }>(),
      skipped: new Set<string>(),
    };
  // `"meetings"."id"`: a bare "id" would be the inner table's.
  const count = (table: typeof meetingDecisions | typeof meetingDrafts) =>
    sql<number>`(select count(*)::int from ${table} where ${table.meetingId} = ${meetings}."id")`;
  const [logs, skips] = await Promise.all([
    db
      .select({
        id: meetings.id,
        key: meetings.calendarKey,
        notes: meetings.notes,
        transcript: sql<boolean>`${meetings.transcript} <> ''`,
        decisions: count(meetingDecisions),
        drafts: count(meetingDrafts),
      })
      .from(meetings)
      .where(inArray(meetings.calendarKey, keys)),
    db
      .select({ key: meetingSkips.calendarKey })
      .from(meetingSkips)
      .where(inArray(meetingSkips.calendarKey, keys)),
  ]);
  return {
    logs: new Map(
      logs.map((log) => [log.key!, { id: log.id, written: isWritten(log), draft: log.drafts > 0 }]),
    ),
    skipped: new Set(skips.map((skip) => skip.key)),
  };
}

function endedMeetings(entries: CalendarEvent[], now: Date) {
  return entries
    .filter((entry) => isLoggable(entry) && Date.parse(entry.end) <= now.getTime())
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
}

/** Whether a meeting still needs a log is shared, independent of anyone's reminders. */
async function waiting(db: DbOrTx, ended: CalendarEvent[]): Promise<OpenMeeting[]> {
  const { logs, skipped } = await knownMeetings(db, ended.map(calendarKeyOf));
  return ended.flatMap((entry) => {
    const key = calendarKeyOf(entry);
    const log = logs.get(key);
    if (skipped.has(key) || log?.written) return [];
    return [
      {
        eventId: entry.id,
        seriesId: entry.seriesId,
        title: entry.title,
        start: entry.start,
        end: entry.end,
        others: entry.attendees.filter((attendee) => !attendee.self).length,
        logId: log?.id ?? null,
        draft: log?.draft ?? false,
      },
    ];
  });
}

/** The person's meetings between two instants, or why they cannot be read. */
async function calendar(db: DbOrTx, person: Person, start: Date, end: Date) {
  if (!(await moduleActive(db, "connections"))) return { state: "unavailable" as SourceState, items: [] };
  return calendarOf(person, { start, end });
}

/** AI apps see all recent meetings waiting for a log, including dismissed dates. */
export async function recentMeetings(
  db: DbOrTx,
  person: Person,
  now = new Date(),
): Promise<MeetingsOverview> {
  const zone = zoneOrUtc(person.timeZone);
  const day = dayBounds(now, zone);
  const read = await calendar(db, person, startOfDate(askSince(day.date), zone), day.end);
  if (read.state !== "ok") return { state: read.state, toLog: [], today: [] };
  return { state: "ok", toLog: await waiting(db, endedMeetings(read.items, now)), today: [] };
}

async function remindersOf(db: DbOrTx, userId: string) {
  const rows = await db
    .select({ id: meetingReminders.seriesId })
    .from(meetingReminders)
    .where(eq(meetingReminders.userId, userId));
  return new Set(rows.map((row) => row.id));
}

/** Only the overview filters by personal reminder choices. */
export async function meetingsOverview(
  db: DbOrTx,
  person: Person,
  now = new Date(),
): Promise<MeetingsOverview> {
  const recent = await recentMeetings(db, person, now);
  if (!recent.toLog.some((meeting) => meeting.seriesId)) return recent;
  const [enabled, dismissals] = await Promise.all([
    remindersOf(db, person.id),
    db
      .select({ id: meetingDismissals.eventId })
      .from(meetingDismissals)
      .where(eq(meetingDismissals.userId, person.id)),
  ]);
  const dismissed = new Set(dismissals.map((row) => row.id));
  const toLog = recent.toLog.filter(
    ({ seriesId, eventId }) => !seriesId || (enabled.has(seriesId) && !dismissed.has(eventId)),
  );
  return { ...recent, toLog };
}

/** The person's meetings of the last `UNLOGGED_DAYS` days without a log (the meetings page). */
export async function unloggedMeetings(db: DbOrTx, person: Person, now = new Date()): Promise<UnloggedList> {
  const zone = zoneOrUtc(person.timeZone);
  const day = dayBounds(now, zone);
  const read = await calendar(db, person, startOfDate(daysBefore(day.date, UNLOGGED_DAYS), zone), now);
  if (read.state !== "ok") return { state: read.state, items: [], series: [] };
  const ended = endedMeetings(read.items, now);
  const [items, enabled] = await Promise.all([waiting(db, ended), remindersOf(db, person.id)]);
  // Keep the switch available even when every recent date already has a log.
  const series = new Map<string, MeetingSeries>();
  for (const { seriesId, id, title } of ended) {
    if (seriesId && !series.has(seriesId)) {
      series.set(seriesId, { id: seriesId, eventId: id, title, enabled: enabled.has(seriesId) });
    }
  }
  return { state: "ok", items, series: [...series.values()] };
}

/** A meeting of the person's calendar that may be logged, read again from the calendar. */
async function loggableEntry(db: DbOrTx, person: Person, eventId: string): Promise<CalendarEvent> {
  if (!(await moduleActive(db, "connections"))) throw notFound("This meeting is not in your calendar");
  const { state, found } = await calendarEventOf(person, eventId);
  const entry = found?.event ?? null;
  if (state !== "ok") {
    throw new AppError(
      409,
      "calendar_" + state,
      "Your Google calendar can't be read. Check your connected accounts.",
    );
  }
  if (!entry || entry.response === "declined") throw notFound("This meeting is not in your calendar");
  if (!isLoggable(entry))
    throw new AppError(409, "not_loggable", "Private, all-day and one-person events are not logged");
  return entry;
}

/** Opens the log of a meeting of the person's calendar; the first person starts it. */
export async function logFromCalendar(
  db: DbOrTx,
  person: Person,
  who: Writer,
  eventId: string,
): Promise<{ id: string; created: boolean }> {
  const entry = await loggableEntry(db, person, eventId);
  const domains = await internalDomains(db);
  return db.transaction(async (tx) => {
    const emails = entry.attendees.filter((attendee) => !attendee.self).map((attendee) => attendee.email);
    const people =
      emails.length > 0
        ? await tx
            .select({ id: users.id, email: users.email, name: users.name })
            .from(users)
            .where(and(inArray(users.email, emails), isNotNull(users.role)))
        : [];
    const byEmail = new Map(people.map((person) => [person.email, person]));
    const [me] = await tx
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, person.id));
    return startLog(tx, who, {
      calendarKey: calendarKeyOf(entry),
      seriesKey: seriesKeyOf(entry),
      title: entry.title ?? "Meeting",
      startsAt: new Date(entry.start),
      endsAt: new Date(entry.end),
      // The person themselves, whatever address their calendar uses.
      attendees: entry.attendees.map((attendee) => {
        if (attendee.self) return { email: me!.email, name: me!.name, userId: person.id };
        const known = byEmail.get(attendee.email);
        return { email: attendee.email, name: known?.name ?? attendee.name, userId: known?.id ?? null };
      }),
      domains,
    });
  });
}

/** The calendar determines the series, never a caller-supplied series ID. */
export async function setSeriesReminder(db: DbOrTx, person: Person, input: SeriesReminder) {
  const { seriesId } = await loggableEntry(db, person, input.eventId);
  if (!seriesId) throw conflict("This meeting is not part of a series", "not_recurring");
  if (input.enabled) {
    await db.insert(meetingReminders).values({ userId: person.id, seriesId }).onConflictDoNothing();
  } else {
    await db
      .delete(meetingReminders)
      .where(and(eq(meetingReminders.userId, person.id), eq(meetingReminders.seriesId, seriesId)));
  }
}

/** A recurring date can only be dismissed personally. One-offs still close for everyone. */
export async function skipFromCalendar(db: DbOrTx, person: Person, eventId: string) {
  const entry = await loggableEntry(db, person, eventId);
  if (entry.seriesId) {
    await db.insert(meetingDismissals).values({ userId: person.id, eventId: entry.id }).onConflictDoNothing();
    return;
  }
  await skipMeeting(db, person.id, calendarKeyOf(entry));
}
