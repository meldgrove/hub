import { sql } from "drizzle-orm";
import { boolean, check, date, index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { LOG_ACTIONS, type LogAction } from "@hub/shared/api/meetings";
import { users } from "../../db/schema/auth";

/*
 * Meeting logs (docs/meetings.md). One log per meeting: a meeting of the
 * calendar is known by its `calendar_key` (the event's iCalendar UID and its
 * start in the series), the same in every invited person's calendar, so the
 * first person who writes takes it for everyone. Tasks are kept in the inbox
 * of Projects; `meeting_tasks` remembers them for the log.
 */

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();
const sqlList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const meetings = pgTable(
  "meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The meeting in the calendar; null for a log written by hand. */
    calendarKey: text("calendar_key").unique(),
    /** The series of a recurring meeting (its iCalendar UID). */
    seriesKey: text("series_key"),
    title: text("title").notNull(),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    notes: text("notes").notNull().default(""),
    /** The meeting's transcript, plain text (trimmed; empty when there is none). */
    transcript: text("transcript").notNull().default(""),
    /** When the transcript last changed: a change based on an older one is refused. */
    transcriptUpdatedAt: timestamptz("transcript_updated_at"),
    /** Who started the log: they may delete it. */
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    /** When the title or notes last changed (the transcript has its own). */
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("meetings_starts_idx").on(table.startsAt),
    index("meetings_series_idx").on(table.seriesKey, table.startsAt),
  ],
);

/** The people of a meeting, as the calendar (or the writer) named them. */
export const meetingAttendees = pgTable(
  "meeting_attendees",
  {
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    /** Lowercase. */
    email: text("email").notNull(),
    name: text("name"),
    /** A person of the Hub: they write in the log. */
    userId: uuid("user_id").references(() => users.id),
    internal: boolean("internal").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.meetingId, table.email] }),
    index("meeting_attendees_user_idx").on(table.userId),
  ],
);

export const meetingDecisions = pgTable(
  "meeting_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [index("meeting_decisions_meeting_idx").on(table.meetingId)],
);

export const meetingTasks = pgTable(
  "meeting_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    assigneeId: uuid("assignee_id").references(() => users.id),
    dueDate: date("due_date", { mode: "string" }),
    /** The task in the inbox of Projects; null when Projects was off. */
    projectTaskId: uuid("project_task_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [index("meeting_tasks_meeting_idx").on(table.meetingId)],
);

/** Notes an AI app drafted, until a person uses or dismisses them. */
export const meetingDrafts = pgTable(
  "meeting_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    /** The person whose app wrote it. */
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    app: text("app").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("meeting_drafts_meeting_idx").on(table.meetingId)],
);

/** Every change of a log, with the texts before and after. */
export const meetingEvents = pgTable(
  "meeting_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id),
    /** The AI app that made the change. */
    app: text("app"),
    action: text("action").$type<LogAction>().notNull(),
    before: text("before"),
    after: text("after"),
    at: timestamptz("at").notNull().defaultNow(),
  },
  (table) => [
    index("meeting_events_meeting_idx").on(table.meetingId, table.at),
    check("meeting_events_action_check", sql`${table.action} in (${sqlList(LOG_ACTIONS)})`),
  ],
);

/** Meetings someone chose not to log: nobody is asked about them again. */
export const meetingSkips = pgTable("meeting_skips", {
  calendarKey: text("calendar_key").primaryKey(),
  skippedBy: uuid("skipped_by")
    .notNull()
    .references(() => users.id),
  skippedAt: timestamptz("skipped_at").notNull().defaultNow(),
});
