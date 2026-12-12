import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { BriefPoint } from "@hub/shared/api/brief";
import { users } from "../../db/schema/auth";

/**
 * Each person's morning brief, one per day. Kept 30 days. Holds what the
 * model wrote, never the emails, meetings or tasks it was written from.
 */
export const briefs = pgTable(
  "briefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The day it is for, in the person's time zone. */
    date: date("date", { mode: "string" }).notNull(),
    /** writing, ready or failed. */
    status: text("status").notNull(),
    summary: text("summary").notNull().default(""),
    points: jsonb("points").$type<BriefPoint[]>().notNull().default([]),
    /** Sources that could not be read (`BRIEF_SOURCES`). */
    unread: jsonb("unread").$type<string[]>().notNull().default([]),
    /** Why writing failed: an `AiError` code or "internal". Never texts. */
    error: text("error"),
    attempts: integer("attempts").notNull().default(1),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_briefs_user_date").on(table.userId, table.date),
    index("idx_briefs_created").on(table.createdAt),
  ],
);

/** When a person's brief is written. No row: the defaults (`DEFAULT_BRIEF_PREFERENCES`). */
export const briefPreferences = pgTable("brief_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull(),
  /** HH:MM in the person's time zone. */
  time: text("time").notNull(),
  /** ISO weekdays, 1 is Monday. */
  days: integer("days").array().notNull(),
  /** Null keeps the original schedule for people with a connected account. */
  sources: text("sources").array(),
  emailPreviews: boolean("email_previews").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
