import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  HISTORY_ACTIONS,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type HistoryAction,
  type ProjectStatus,
  type TaskPriority,
  type TaskStatus,
} from "@hub/shared/api/projects";
import { users } from "../../db/schema/auth";
import { teams } from "../../db/schema/app";

/*
 * Projects and tasks (docs/projects.md). People are `users`, teams are
 * `teams`. A task without a project (`project_id` null) is in the inbox,
 * seen only by its assignee and creator. Nothing is deleted: a task leaves
 * its project by being archived,
 * a comment an AI app wrote is hidden when its change is undone, and
 * `project_events` records every change, with the AI app that made it.
 */

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();
const updatedAt = () => timestamptz("updated_at").notNull().defaultNow();
const sqlList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Shown as P-<number>. */
    number: integer("number").notNull().unique().generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    goal: text("goal").notNull().default(""),
    status: text("status").$type<ProjectStatus>().notNull(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id),
    teamId: uuid("team_id").references(() => teams.id),
    startDate: date("start_date", { mode: "string" }),
    deadline: date("deadline", { mode: "string" }),
    /** What an AI app reads first when it works on the project. */
    instructions: text("instructions").notNull().default(""),
    links: jsonb("links")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("projects_status_idx").on(table.status),
    check("projects_status_check", sql`${table.status} in (${sqlList(PROJECT_STATUSES)})`),
  ],
);

/** People who work on a project besides its owner. */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index("project_members_user_idx").on(table.userId),
  ],
);

export const projectTasks = pgTable(
  "project_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Shown as T-<number>. */
    number: integer("number").notNull().unique().generatedAlwaysAsIdentity(),
    /** Null: in the inbox, until it moves into a project. */
    projectId: uuid("project_id").references(() => projects.id),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").$type<TaskStatus>().notNull(),
    priority: text("priority").$type<TaskPriority>().notNull(),
    assigneeId: uuid("assignee_id").references(() => users.id),
    dueDate: date("due_date", { mode: "string" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    /** Taken out of the project; restored by clearing it. */
    archivedAt: timestamptz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("project_tasks_project_idx").on(table.projectId, table.status),
    index("project_tasks_inbox_idx")
      .on(table.createdBy)
      .where(sql`${table.projectId} is null`),
    index("project_tasks_assignee_idx")
      .on(table.assigneeId)
      .where(sql`${table.archivedAt} is null`),
    check("project_tasks_status_check", sql`${table.status} in (${sqlList(TASK_STATUSES)})`),
    check("project_tasks_priority_check", sql`${table.priority} in (${sqlList(TASK_PRIORITIES)})`),
  ],
);

export const projectComments = pgTable(
  "project_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => projectTasks.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    /** The AI app that wrote it for its author; null when the person wrote it in the Hub. */
    app: text("app"),
    text: text("text").notNull(),
    /** Hidden when the change that added it was undone. */
    hiddenAt: timestamptz("hidden_at"),
    createdAt: createdAt(),
  },
  (table) => [index("project_comments_task_idx").on(table.taskId, table.createdAt)],
);

/** One field's value before and after a change. */
export type Change = { from: unknown; to: unknown };

/** Every change to a project, its tasks and comments. */
export const projectEvents = pgTable(
  "project_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The task's project at the time; null for a task in the inbox. */
    projectId: uuid("project_id").references(() => projects.id),
    taskId: uuid("task_id").references(() => projectTasks.id),
    commentId: uuid("comment_id").references(() => projectComments.id),
    /** The person who made the change, or for whom their AI app made it. */
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    /** The AI app that made it (e.g. "Claude"); null for a change in the Hub. */
    app: text("app"),
    action: text("action").$type<HistoryAction>().notNull(),
    /** The fields that changed, with the values before and after (what undo restores). */
    changes: jsonb("changes")
      .$type<Record<string, Change>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** The change this one reverts. A change is reverted at most once. */
    undoes: uuid("undoes").references((): AnyPgColumn => projectEvents.id),
    createdAt: timestamptz("created_at")
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index("project_events_project_idx").on(table.projectId, table.createdAt),
    index("project_events_task_idx").on(table.taskId, table.createdAt),
    index("project_events_app_idx")
      .on(table.actorId, table.createdAt)
      .where(sql`${table.app} is not null`),
    uniqueIndex("project_events_undoes_idx").on(table.undoes),
    check("project_events_action_check", sql`${table.action} in (${sqlList(HISTORY_ACTIONS)})`),
  ],
);
