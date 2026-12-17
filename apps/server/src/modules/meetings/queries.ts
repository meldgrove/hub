import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import {
  LOGS_PER_PAGE,
  LONG_LOG_ACTIONS,
  type LogDetailQuery,
  type LogHistory,
  type LogList,
  type LogListQuery,
  type MeetingLog,
} from "@hub/shared/api/meetings";
import { aiConfigured } from "../../ai";
import type { DbOrTx } from "../../db/client";
import { users } from "../../db/schema";
import { canDeleteLog, canEditLog } from "./rules";
import { meetingAttendees, meetingDecisions, meetingDrafts, meetingEvents, meetings } from "./schema";

/** Every member reads every log (docs/meetings.md); these read them. */

// `"meetings"."id"`: a bare "id" would be the inner table's.
const count = (table: typeof meetingDecisions | typeof meetingAttendees) =>
  sql<number>`(select count(*)::int from ${table} where ${table.meetingId} = ${meetings}."id")`;

/** The logs, the latest meeting first. */
export async function listLogs(db: DbOrTx, query: LogListQuery): Promise<LogList> {
  const page = query.page ?? 1;
  const rows = await db
    .select({
      id: meetings.id,
      title: meetings.title,
      startsAt: meetings.startsAt,
      endsAt: meetings.endsAt,
      attendees: count(meetingAttendees),
      decisions: count(meetingDecisions),
      writerId: users.id,
      writerName: users.name,
    })
    .from(meetings)
    .leftJoin(users, eq(users.id, meetings.createdBy))
    .orderBy(desc(meetings.startsAt), desc(meetings.id))
    .limit(LOGS_PER_PAGE + 1)
    .offset((page - 1) * LOGS_PER_PAGE);
  return {
    items: rows.slice(0, LOGS_PER_PAGE).map((row) => ({
      id: row.id,
      title: row.title,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      attendees: row.attendees,
      decisions: row.decisions,
      tasks: 0,
      writtenBy: row.writerId ? { id: row.writerId, name: row.writerName! } : null,
    })),
    more: rows.length > LOGS_PER_PAGE,
  };
}

const names = async (db: DbOrTx, ids: (string | null)[]) => {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, wanted));
  return new Map(rows.map((row) => [row.id, row.name.trim() || "?"]));
};

/** The latest changes include old transcripts, which can be much larger than the log. */
export async function logHistory(db: DbOrTx, id: string, mode: "inline" | "display"): Promise<LogHistory> {
  const { at, actorId, app, action, before, after } = meetingEvents;
  const events = await db
    .select({
      at,
      actorId,
      app,
      action,
      before,
      name: users.name,
      // Do not fetch each long text twice. Old clients still get both versions.
      after:
        mode === "inline"
          ? after
          : sql<string | null>`case when ${inArray(action, LONG_LOG_ACTIONS)} then null else ${after} end`,
    })
    .from(meetingEvents)
    .leftJoin(users, eq(users.id, meetingEvents.actorId))
    .where(eq(meetingEvents.meetingId, id))
    .orderBy(desc(meetingEvents.at), desc(meetingEvents.id))
    .limit(100);
  return events.map((event) => ({
    at: event.at.toISOString(),
    actor: event.actorId ? { id: event.actorId, name: event.name?.trim() || "?" } : null,
    app: event.app,
    action: event.action,
    before: event.before,
    after: event.after,
  }));
}

/** A log as `viewer` sees it; null when there is none. */
export async function logDetail(
  db: DbOrTx,
  viewer: { personId: string; isAdmin: boolean },
  id: string,
  query: LogDetailQuery = {},
): Promise<MeetingLog | null> {
  const [log] = await db.select().from(meetings).where(eq(meetings.id, id));
  if (!log) return null;
  const [attendees, decisions, history, previous] = await Promise.all([
    db
      .select()
      .from(meetingAttendees)
      .where(eq(meetingAttendees.meetingId, id))
      .orderBy(desc(meetingAttendees.internal), asc(meetingAttendees.name), asc(meetingAttendees.email)),
    db
      .select({ id: meetingDecisions.id, text: meetingDecisions.text })
      .from(meetingDecisions)
      .where(eq(meetingDecisions.meetingId, id))
      .orderBy(asc(meetingDecisions.createdAt), asc(meetingDecisions.id)),
    query.history === "omit" ? [] : logHistory(db, id, "inline"),
    log.seriesKey
      ? db
          .select({ id: meetings.id, title: meetings.title, startsAt: meetings.startsAt })
          .from(meetings)
          .where(and(eq(meetings.seriesKey, log.seriesKey), lt(meetings.startsAt, log.startsAt)))
          .orderBy(desc(meetings.startsAt))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : null,
  ]);
  const canEdit = canEditLog(viewer.personId, {
    createdBy: log.createdBy,
    attendeeIds: attendees.map((a) => a.userId),
  });
  const drafts = canEdit
    ? await db
        .select()
        .from(meetingDrafts)
        .where(eq(meetingDrafts.meetingId, id))
        .orderBy(asc(meetingDrafts.createdAt))
    : [];
  const people = await names(db, [log.createdBy, ...drafts.map((draft) => draft.authorId)]);
  const ref = (personId: string | null) =>
    personId ? { id: personId, name: people.get(personId) ?? "?" } : null;
  return {
    id: log.id,
    title: log.title,
    startsAt: log.startsAt.toISOString(),
    endsAt: log.endsAt.toISOString(),
    notes: log.notes,
    transcript: log.transcript,
    transcriptUpdatedAt: log.transcriptUpdatedAt?.toISOString() ?? null,
    fromCalendar: log.calendarKey !== null,
    attendees: attendees.map((attendee) => ({
      name: attendee.name?.trim() || attendee.email,
      email: attendee.email,
      personId: attendee.userId,
      internal: attendee.internal,
    })),
    decisions,
    tasks: [],
    drafts: drafts.map((draft) => ({
      id: draft.id,
      app: draft.app,
      author: ref(draft.authorId),
      text: draft.text,
      createdAt: draft.createdAt.toISOString(),
    })),
    writtenBy: ref(log.createdBy),
    createdAt: log.createdAt.toISOString(),
    updatedAt: log.updatedAt.toISOString(),
    canEdit,
    canDelete: canDeleteLog(viewer, log),
    canSuggest: canEdit && (await aiConfigured(db)),
    previous: previous
      ? {
          id: previous.id,
          title: previous.title,
          startsAt: previous.startsAt.toISOString(),
          tasks: [],
        }
      : null,
    history,
  };
}

/** Logs whose title or notes contain words (for AI apps), the latest first. */
export async function findLogs(db: DbOrTx, words: string | undefined, limit: number) {
  const pattern = words ? `%${words.replace(/[\\%_]/g, (character) => `\\${character}`)}%` : null;
  return db
    .select({ id: meetings.id, title: meetings.title, startsAt: meetings.startsAt })
    .from(meetings)
    .where(
      pattern
        ? sql`(${meetings.title} ilike ${pattern} or ${meetings.notes} ilike ${pattern})`
        : isNotNull(meetings.id),
    )
    .orderBy(desc(meetings.startsAt))
    .limit(limit);
}
