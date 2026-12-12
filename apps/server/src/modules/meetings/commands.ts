import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type {
  DecisionInput,
  LogAction,
  LogChange,
  ManualLog,
  MeetingTaskInput,
  TranscriptChange,
} from "@hub/shared/api/meetings";
import { moduleActive } from "../../core/modules";
import type { DbOrTx } from "../../db/client";
import { users } from "../../db/schema";
import { conflict, forbidden, notFound, validationError } from "../../http/errors";
import { noteChanged } from "../../knowledge/source";
import { documentUrl } from "../../knowledge/search";
import { createInboxTask } from "../projects";
import { canDeleteLog, canEditLog, domainOf, monthsBefore } from "./rules";
import {
  meetingAttendees,
  meetingDecisions,
  meetingDrafts,
  meetingEvents,
  meetings,
  meetingSkips,
  meetingTasks,
} from "./schema";

/*
 * Every change of a meeting log (docs/meetings.md). Each one checks who may
 * make it, records an event in `meeting_events` and queues the log for the
 * index, in one transaction.
 */

/** Who changes a log: a person, or their AI app (`app`). */
export type Writer = { personId: string; isAdmin: boolean; app: string | null };

export const logPath = (id: string) => `/meetings/${id}`;

async function record(
  tx: DbOrTx,
  who: Writer,
  meetingId: string,
  action: LogAction,
  texts: { before?: string | null; after?: string | null } = {},
) {
  await tx.insert(meetingEvents).values({
    meetingId,
    actorId: who.personId,
    app: who.app,
    action,
    before: texts.before ?? null,
    after: texts.after ?? null,
  });
  await noteChanged(tx, "meetings", meetingId);
}

/** The log, locked for the change, and who was there. */
async function lockLog(tx: DbOrTx, id: string) {
  const [log] = await tx.select().from(meetings).where(eq(meetings.id, id)).for("update");
  if (!log) throw notFound("This meeting log does not exist");
  const people = await tx
    .select({ userId: meetingAttendees.userId })
    .from(meetingAttendees)
    .where(eq(meetingAttendees.meetingId, id));
  return { ...log, attendeeIds: people.map((person) => person.userId) };
}

const NOT_YOURS = "Only the meeting's people and whoever started the log write in it";

async function editableLog(tx: DbOrTx, who: Writer, id: string) {
  const log = await lockLog(tx, id);
  if (!canEditLog(who.personId, log)) throw forbidden(NOT_YOURS);
  return log;
}

/** The text of a log as its history keeps it. */
const fullText = (log: { title: string; notes: string }) => `# ${log.title}\n\n${log.notes}`.trim();

/** Who was in a meeting, as the log stores them. */
export type NewAttendee = { email: string; name: string | null; userId: string | null };

/**
 * Starts a log. With a `calendarKey` that already has one, nothing changes
 * and the existing log is returned: the first person takes it for everyone.
 */
export async function startLog(
  tx: DbOrTx,
  who: Writer,
  log: {
    calendarKey: string | null;
    seriesKey: string | null;
    title: string;
    startsAt: Date;
    endsAt: Date;
    attendees: NewAttendee[];
    domains: ReadonlySet<string>;
  },
): Promise<{ id: string; created: boolean }> {
  if (log.calendarKey) {
    await lockMeeting(tx, log.calendarKey);
    const [skipped] = await tx
      .select({ at: meetingSkips.skippedAt })
      .from(meetingSkips)
      .where(eq(meetingSkips.calendarKey, log.calendarKey));
    if (skipped) throw conflict("Someone of the meeting chose not to log it", "skipped");
  }
  const [created] = await tx
    .insert(meetings)
    .values({
      calendarKey: log.calendarKey,
      seriesKey: log.seriesKey,
      title: log.title,
      startsAt: log.startsAt,
      endsAt: log.endsAt,
      createdBy: who.personId,
    })
    .onConflictDoNothing({ target: meetings.calendarKey })
    .returning({ id: meetings.id });
  if (!created) {
    const [existing] = await tx
      .select({ id: meetings.id })
      .from(meetings)
      .where(eq(meetings.calendarKey, log.calendarKey!));
    return { id: existing!.id, created: false };
  }
  const people = new Map(log.attendees.map((attendee) => [attendee.email.toLowerCase(), attendee]));
  if (people.size > 0) {
    await tx.insert(meetingAttendees).values(
      [...people].map(([email, attendee]) => ({
        meetingId: created.id,
        email,
        name: attendee.name,
        userId: attendee.userId,
        internal: attendee.userId !== null || log.domains.has(domainOf(email)),
      })),
    );
  }
  await record(tx, who, created.id, "log.created");
  return { id: created.id, created: true };
}

/** A log written by hand, with the person and the Hub's people they name. */
export async function createManualLog(
  db: DbOrTx,
  who: Writer,
  input: ManualLog,
  domains: ReadonlySet<string>,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const ids = [...new Set([who.personId, ...input.attendeeIds])];
    const people = await tx
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(and(inArray(users.id, ids), isNotNull(users.role)));
    if (people.length !== ids.length) throw validationError({ attendeeIds: "Choose people of the Hub" });
    const { id } = await startLog(tx, who, {
      calendarKey: null,
      seriesKey: null,
      title: input.title,
      startsAt: new Date(input.startsAt),
      endsAt: new Date(input.endsAt),
      attendees: people.map((person) => ({ email: person.email, name: person.name, userId: person.id })),
      domains,
    });
    return { id };
  });
}

/**
 * Changes the title and notes. `updatedAt` must be the one the change is
 * based on: when someone else saved meanwhile, the change is refused.
 */
export async function changeLog(
  db: DbOrTx,
  who: Writer,
  id: string,
  change: LogChange,
): Promise<{ changed: boolean }> {
  return db.transaction(async (tx) => {
    const log = await editableLog(tx, who, id);
    if (log.updatedAt.toISOString() !== new Date(change.updatedAt).toISOString()) {
      throw conflict("Someone changed this log meanwhile. Copy your text, then reload the page.", "changed");
    }
    if (log.title === change.title && log.notes === change.notes) return { changed: false };
    await tx
      .update(meetings)
      .set({ title: change.title, notes: change.notes, updatedAt: sql`now()` })
      .where(eq(meetings.id, id));
    await record(tx, who, id, "log.changed", { before: fullText(log), after: fullText(change) });
    return { changed: true };
  });
}

/**
 * Replaces the transcript. `updatedAt` must be the transcript's own (null
 * when there was none): a transcript someone saved meanwhile is not overwritten.
 */
export async function changeTranscript(
  db: DbOrTx,
  who: Writer,
  id: string,
  change: TranscriptChange,
): Promise<{ changed: boolean }> {
  return db.transaction(async (tx) => {
    const log = await editableLog(tx, who, id);
    const base = change.updatedAt === null ? null : new Date(change.updatedAt).toISOString();
    if ((log.transcriptUpdatedAt?.toISOString() ?? null) !== base) {
      throw conflict(
        "Someone changed the transcript meanwhile. Copy your text, then reload the page.",
        "changed",
      );
    }
    if (log.transcript === change.transcript) return { changed: false };
    await tx
      .update(meetings)
      .set({ transcript: change.transcript, transcriptUpdatedAt: sql`now()` })
      .where(eq(meetings.id, id));
    await record(tx, who, id, "transcript.changed", {
      before: log.transcript || null,
      after: change.transcript || null,
    });
    return { changed: true };
  });
}

export async function addDecision(db: DbOrTx, who: Writer, id: string, input: DecisionInput) {
  return db.transaction(async (tx) => {
    await editableLog(tx, who, id);
    const [decision] = await tx
      .insert(meetingDecisions)
      .values({ meetingId: id, text: input.text, createdBy: who.personId })
      .returning({ id: meetingDecisions.id });
    await record(tx, who, id, "decision.added", { after: input.text });
    return { id: decision!.id };
  });
}

export async function removeDecision(db: DbOrTx, who: Writer, id: string, decisionId: string) {
  await db.transaction(async (tx) => {
    await editableLog(tx, who, id);
    const [removed] = await tx
      .delete(meetingDecisions)
      .where(and(eq(meetingDecisions.id, decisionId), eq(meetingDecisions.meetingId, id)))
      .returning({ text: meetingDecisions.text });
    if (!removed) throw notFound("This decision does not exist");
    await record(tx, who, id, "decision.removed", { before: removed.text });
  });
}

/**
 * A task of the meeting. While Projects is on, it goes to the inbox of
 * Projects, where its assignee and the person who added it see it.
 */
export async function addTask(db: DbOrTx, who: Writer, id: string, input: MeetingTaskInput) {
  const projects = await moduleActive(db, "projects");
  return db.transaction(async (tx) => {
    const log = await editableLog(tx, who, id);
    if (input.assigneeId) {
      const [person] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, input.assigneeId), isNotNull(users.role)));
      if (!person) throw validationError({ assigneeId: "Choose someone with access to the Hub" });
    }
    const projectTask = projects
      ? await createInboxTask(tx, who, {
          title: input.title,
          description: `From the meeting log "${log.title}": ${documentUrl(logPath(id))}`,
          assigneeId: input.assigneeId,
          dueDate: input.dueDate,
        })
      : null;
    const [task] = await tx
      .insert(meetingTasks)
      .values({
        meetingId: id,
        title: input.title,
        assigneeId: input.assigneeId,
        dueDate: input.dueDate,
        projectTaskId: projectTask?.id ?? null,
        createdBy: who.personId,
      })
      .returning({ id: meetingTasks.id });
    await record(tx, who, id, "task.added", { after: input.title });
    return { id: task!.id, taskNumber: projectTask?.number ?? null };
  });
}

/** Takes a task off the log; the task in Projects stays. */
export async function removeTask(db: DbOrTx, who: Writer, id: string, taskId: string) {
  await db.transaction(async (tx) => {
    await editableLog(tx, who, id);
    const [removed] = await tx
      .delete(meetingTasks)
      .where(and(eq(meetingTasks.id, taskId), eq(meetingTasks.meetingId, id)))
      .returning({ title: meetingTasks.title });
    if (!removed) throw notFound("This task does not exist");
    await record(tx, who, id, "task.removed", { before: removed.title });
  });
}

/** Notes an AI app drafted; they show to the log's people until one of them uses or dismisses them. */
export async function addDraft(db: DbOrTx, who: Writer & { app: string }, id: string, text: string) {
  return db.transaction(async (tx) => {
    await editableLog(tx, who, id);
    const [draft] = await tx
      .insert(meetingDrafts)
      .values({ meetingId: id, authorId: who.personId, app: who.app, text })
      .returning({ id: meetingDrafts.id });
    await record(tx, who, id, "draft.added");
    return { id: draft!.id };
  });
}

/** Adds a draft to the notes (below what is there) and removes the draft. */
export async function useDraft(db: DbOrTx, who: Writer, id: string, draftId: string) {
  await db.transaction(async (tx) => {
    const log = await editableLog(tx, who, id);
    const [draft] = await tx
      .delete(meetingDrafts)
      .where(and(eq(meetingDrafts.id, draftId), eq(meetingDrafts.meetingId, id)))
      .returning({ text: meetingDrafts.text });
    if (!draft) throw notFound("This draft does not exist");
    const notes = log.notes.trim() ? `${log.notes.trimEnd()}\n\n${draft.text}` : draft.text;
    await tx
      .update(meetings)
      .set({ notes, updatedAt: sql`now()` })
      .where(eq(meetings.id, id));
    await record(tx, who, id, "draft.used", { before: fullText(log), after: fullText({ ...log, notes }) });
  });
}

export async function dismissDraft(db: DbOrTx, who: Writer, id: string, draftId: string) {
  await db.transaction(async (tx) => {
    await editableLog(tx, who, id);
    const [draft] = await tx
      .delete(meetingDrafts)
      .where(and(eq(meetingDrafts.id, draftId), eq(meetingDrafts.meetingId, id)))
      .returning({ id: meetingDrafts.id });
    if (!draft) throw notFound("This draft does not exist");
    await record(tx, who, id, "draft.dismissed");
  });
}

/** Deletes a log with its history. Its tasks stay in Projects. */
export async function deleteLog(db: DbOrTx, who: Writer, id: string) {
  await db.transaction(async (tx) => {
    const log = await lockLog(tx, id);
    if (!canDeleteLog(who, log)) throw forbidden("Only whoever started the log and admins delete it");
    await tx.delete(meetings).where(eq(meetings.id, id));
    await noteChanged(tx, "meetings", id, { narrowsAccess: true });
  });
}

/**
 * "Don't log": nobody is asked about the meeting again. A log someone
 * started without writing in it goes; a written one stays.
 */
export async function skipMeeting(db: DbOrTx, personId: string, calendarKey: string) {
  await db.transaction(async (tx) => {
    await lockMeeting(tx, calendarKey);
    const [log] = await tx
      .select({ id: meetings.id })
      .from(meetings)
      .where(eq(meetings.calendarKey, calendarKey))
      .for("update");
    if (log) {
      const written = await tx.execute<{ written: boolean }>(sql`
        select (m.notes <> '' or m.transcript <> ''
          or exists (select 1 from ${meetingDecisions} d where d.meeting_id = m.id)
          or exists (select 1 from ${meetingTasks} t where t.meeting_id = m.id)) as written
        from ${meetings} m where m.id = ${log.id}`);
      if (written.rows[0]?.written) throw conflict("Someone already wrote in this meeting's log", "logged");
      await tx.delete(meetings).where(eq(meetings.id, log.id));
      await noteChanged(tx, "meetings", log.id, { narrowsAccess: true });
    }
    await tx.insert(meetingSkips).values({ calendarKey, skippedBy: personId }).onConflictDoNothing();
  });
}

/** Starting a meeting's log and "Don't log" wait for each other, so one of them wins. */
async function lockMeeting(tx: DbOrTx, calendarKey: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub.meetings'), hashtext(${calendarKey}))`);
}

/** "Don't log" choices are kept this long; the meetings are long off every list by then. */
const SKIPS_KEPT_DAYS = 60;

/** Deletes logs older than the admin's limit, and old "Don't log" choices. */
export async function deleteOldLogs(db: DbOrTx, months: number | null, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    await tx
      .delete(meetingSkips)
      .where(lt(meetingSkips.skippedAt, new Date(now.getTime() - SKIPS_KEPT_DAYS * 86_400_000)));
    if (months === null) return 0;
    const limit = monthsBefore(now, months);
    const deleted = await tx
      .delete(meetings)
      .where(lt(meetings.startsAt, limit))
      .returning({ id: meetings.id });
    for (const { id } of deleted) await noteChanged(tx, "meetings", id, { narrowsAccess: true });
    return deleted.length;
  });
}
