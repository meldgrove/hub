import { and, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { MeetingsOverview, OpenMeeting, SeriesToday, UnloggedList } from "@hub/shared/api/meetings";
import type { SourceState } from "@hub/shared/api/overview";
import { moduleActive } from "../../core/modules";
import { dateIn, dayBounds, startOfDate, zoneOrUtc } from "../../core/time";
import type { DbOrTx } from "../../db/client";
import { users } from "../../db/schema";
import { AppError, notFound } from "../../http/errors";
import { calendarEventOf, calendarOf, type CalendarEvent, type Person } from "../connections";
import { taskStates } from "../projects";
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
import { meetingDecisions, meetingDrafts, meetings, meetingSkips, meetingTasks } from "./schema";

/*
 * Meetings from the person's calendar (Connections): which ones wait for
 * their log, and logs started from them. Nothing of the calendar is stored
 * until someone logs a meeting.
 */

/** What the Hub knows about calendar meetings: their logs and the "Don't log" choices. */
async function knownMeetings(db: DbOrTx, keys: string[]) {
  if (keys.length === 0)
    return {
      logs: new Map<string, { id: string; written: boolean; draft: boolean }>(),
      skipped: new Set<string>(),
    };
  // `"meetings"."id"`: a bare "id" would be the inner table's.
  const count = (table: typeof meetingDecisions | typeof meetingTasks | typeof meetingDrafts) =>
    sql<number>`(select count(*)::int from ${table} where ${table.meetingId} = ${meetings}."id")`;
  const [logs, skips] = await Promise.all([
    db
      .select({
        id: meetings.id,
        key: meetings.calendarKey,
        notes: meetings.notes,
        transcript: sql<boolean>`${meetings.transcript} <> ''`,
        decisions: count(meetingDecisions),
        tasks: count(meetingTasks),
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

/** The meetings of `entries` that ended and wait for their log, the latest first. */
async function waiting(db: DbOrTx, entries: CalendarEvent[], now: Date): Promise<OpenMeeting[]> {
  const ended = entries.filter((entry) => isLoggable(entry) && Date.parse(entry.end) <= now.getTime());
  const { logs, skipped } = await knownMeetings(db, ended.map(calendarKeyOf));
  return ended
    .flatMap((entry) => {
      const key = calendarKeyOf(entry);
      const log = logs.get(key);
      if (skipped.has(key) || log?.written) return [];
      return [
        {
          eventId: entry.id,
          title: entry.title,
          start: entry.start,
          end: entry.end,
          others: entry.attendees.filter((attendee) => !attendee.self).length,
          logId: log?.id ?? null,
          draft: log?.draft ?? false,
        },
      ];
    })
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
}

/** The person's meetings between two instants, or why they cannot be read. */
async function calendar(db: DbOrTx, person: Person, start: Date, end: Date) {
  if (!(await moduleActive(db, "connections"))) return { state: "unavailable" as SourceState, items: [] };
  return calendarOf(person, { start, end });
}

/** The last log of a series before `start`, and how many of its tasks are open (as its log shows them). */
async function lastOfSeries(db: DbOrTx, seriesKey: string, start: Date, viewerId: string) {
  const [log] = await db
    .select({ id: meetings.id, startsAt: meetings.startsAt })
    .from(meetings)
    .where(and(eq(meetings.seriesKey, seriesKey), lt(meetings.startsAt, start)))
    .orderBy(desc(meetings.startsAt))
    .limit(1);
  if (!log) return null;
  const tasks = await db
    .select({ projectTaskId: meetingTasks.projectTaskId })
    .from(meetingTasks)
    .where(eq(meetingTasks.meetingId, log.id));
  const linked = tasks.flatMap((task) => (task.projectTaskId ? [task.projectTaskId] : []));
  const states = (await moduleActive(db, "projects")) ? await taskStates(db, linked, viewerId) : null;
  // Closed only when Projects says so; tasks without a task there stay open.
  const open = tasks.filter(
    (task) => !(task.projectTaskId && states?.get(task.projectTaskId)?.open === false),
  ).length;
  return { log, open };
}

/**
 * The overview's card: meetings of the last `ASK_WORKING_DAYS` working days
 * that wait for their log, and today's meetings of a series whose last log
 * has open tasks.
 */
export async function meetingsOverview(
  db: DbOrTx,
  person: Person,
  now = new Date(),
): Promise<MeetingsOverview> {
  const zone = zoneOrUtc(person.timeZone);
  const day = dayBounds(now, zone);
  const read = await calendar(db, person, startOfDate(askSince(day.date), zone), day.end);
  if (read.state !== "ok") return { state: read.state, toLog: [], today: [] };
  const today: SeriesToday[] = [];
  for (const entry of read.items) {
    const series = seriesKeyOf(entry);
    if (!series || !isLoggable(entry) || Date.parse(entry.end) <= now.getTime()) continue;
    if (dateIn(new Date(entry.start), zone) !== day.date) continue;
    const last = await lastOfSeries(db, series, new Date(entry.start), person.id);
    if (!last || last.open === 0) continue;
    today.push({
      eventId: entry.id,
      title: entry.title,
      start: entry.start,
      previous: { id: last.log.id, startsAt: last.log.startsAt.toISOString() },
      openTasks: last.open,
    });
  }
  return { state: "ok", toLog: await waiting(db, read.items, now), today };
}

/** The person's meetings of the last `UNLOGGED_DAYS` days without a log (the meetings page). */
export async function unloggedMeetings(db: DbOrTx, person: Person, now = new Date()): Promise<UnloggedList> {
  const zone = zoneOrUtc(person.timeZone);
  const day = dayBounds(now, zone);
  const read = await calendar(db, person, startOfDate(daysBefore(day.date, UNLOGGED_DAYS), zone), now);
  if (read.state !== "ok") return { state: read.state, items: [] };
  return { state: "ok", items: await waiting(db, read.items, now) };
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

/** "Don't log" a meeting of the person's calendar. */
export async function skipFromCalendar(db: DbOrTx, person: Person, eventId: string) {
  const entry = await loggableEntry(db, person, eventId);
  await skipMeeting(db, person.id, calendarKeyOf(entry));
}
