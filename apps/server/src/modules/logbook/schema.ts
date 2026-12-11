import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  boolean,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ENTRY_STATUSES,
  ENTRY_TYPES,
  HOW_DECIDED,
  IMPACTS,
  REVERSIBILITIES,
  type EntryStatus,
  type EntryType,
  type HowDecided,
  type Impact,
  type Reversibility,
} from "@hub/shared/api/logbook";
import { REQUESTED_ROLES, RESPONSE_KINDS, type ResponseKind } from "@hub/shared/api/proposals";
import { users } from "../../db/schema/auth";
import { teams } from "../../db/schema/app";

/*
 * The Logbook (docs/logbook.md). People are `users`, teams are `teams`.
 * Nothing here is ever deleted: database triggers (the logbook_no_deletion
 * migration) allow deleting only an unsubmitted draft with its rows, and
 * keep revisions, addenda and events append-only.
 */

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();
const updatedAt = () => timestamptz("updated_at").notNull().defaultNow();
const sqlList = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const PARTICIPANT_ROLES = ["involved", ...REQUESTED_ROLES] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];
export const OUTCOME_RESULTS = ["adopted", "rejected", "withdrawn", "recorded"] as const;
export type OutcomeResult = (typeof OUTCOME_RESULTS)[number];

/** Tags admins manage. Never deleted: an inactive tag stays on its entries. */
export const logbookTags = pgTable(
  "logbook_tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("logbook_tags_name_lower_idx").on(sql`lower(${table.name})`)],
);

/** Updates, decisions and learnings. A proposal is a decision with a `logbook_proposals` row. */
export const logbookEntries = pgTable(
  "logbook_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Shown as LB-<number>. */
    number: integer("number").notNull().unique().generatedAlwaysAsIdentity(),
    type: text("type").$type<EntryType>().notNull(),
    status: text("status").$type<EntryStatus>().notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    /** Details; for decisions the context (a proposal's tension). */
    body: text("body").notNull().default(""),
    /** Why. Required for decisions; for a proposal set when it closes. */
    rationale: text("rationale").notNull().default(""),
    /** Null only on a draft that has none yet. */
    impact: text("impact").$type<Impact>(),
    /** The owning team; null for people in no team. */
    teamId: uuid("team_id").references(() => teams.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    links: jsonb("links")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    supersedesId: uuid("supersedes_id").references((): AnyPgColumn => logbookEntries.id),
    supersededById: uuid("superseded_by_id").references((): AnyPgColumn => logbookEntries.id),
    personalDataConfirmedAt: timestamptz("personal_data_confirmed_at"),
    /** Details, rationale, question, latest proposal text, decision text and addenda, for the search. */
    searchText: text("search_text").notNull().default(""),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('german', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(summary, '')), 'B') || setweight(to_tsvector('english', coalesce(summary, '')), 'B') || setweight(to_tsvector('german', coalesce(summary, '')), 'B') || setweight(to_tsvector('simple', coalesce(search_text, '')), 'C') || setweight(to_tsvector('english', coalesce(search_text, '')), 'C') || setweight(to_tsvector('german', coalesce(search_text, '')), 'C')`,
    ),
    createdAt: createdAt(),
    submittedAt: timestamptz("submitted_at"),
    publishedAt: timestamptz("published_at"),
    /** Last edit of a published update or learning. */
    editedAt: timestamptz("edited_at"),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("logbook_entries_published_idx").on(table.publishedAt.desc()),
    index("logbook_entries_team_idx").on(table.teamId),
    index("logbook_entries_author_idx").on(table.authorId),
    index("logbook_entries_search_idx").using("gin", table.searchVector),
    check("logbook_entries_type_check", sql`${table.type} in (${sqlList(ENTRY_TYPES)})`),
    check("logbook_entries_status_check", sql`${table.status} in (${sqlList(ENTRY_STATUSES)})`),
    check(
      "logbook_entries_impact_check",
      sql`${table.impact} is null or ${table.impact} in (${sqlList(IMPACTS)})`,
    ),
  ],
);

/** Teams an entry affects, besides its owning team. */
export const logbookEntryTeams = pgTable(
  "logbook_entry_teams",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id),
  },
  (table) => [primaryKey({ columns: [table.entryId, table.teamId] })],
);

export const logbookEntryTags = pgTable(
  "logbook_entry_tags",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => logbookTags.id),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.tagId] }),
    index("logbook_entry_tags_tag_idx").on(table.tagId),
  ],
);

export const logbookRelations = pgTable(
  "logbook_relations",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    relatedEntryId: uuid("related_entry_id")
      .notNull()
      .references(() => logbookEntries.id),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.relatedEntryId] }),
    check("logbook_relations_not_self", sql`${table.entryId} <> ${table.relatedEntryId}`),
  ],
);

/** Involved people of a logged decision; consent and feedback givers of a proposal. */
export const logbookParticipants = pgTable(
  "logbook_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").$type<ParticipantRole>().notNull(),
    addedById: uuid("added_by_id")
      .notNull()
      .references(() => users.id),
    addedAt: timestamptz("added_at").notNull().defaultNow(),
    removedAt: timestamptz("removed_at"),
    removedById: uuid("removed_by_id").references(() => users.id),
    removalReason: text("removal_reason"),
  },
  (table) => [
    uniqueIndex("logbook_participants_active_idx")
      .on(table.entryId, table.userId, table.role)
      .where(sql`${table.removedAt} is null`),
    index("logbook_participants_user_idx").on(table.userId),
    check("logbook_participants_role_check", sql`${table.role} in (${sqlList(PARTICIPANT_ROLES)})`),
  ],
);

/** The fields of every decision, logged or from a proposal (a proposal has its row from the first draft). */
export const logbookDecisions = pgTable(
  "logbook_decisions",
  {
    entryId: uuid("entry_id")
      .primaryKey()
      .references(() => logbookEntries.id),
    reversibility: text("reversibility").$type<Reversibility>().notNull(),
    /** Why a one-way decision is hard to reverse. */
    reversibilityReason: text("reversibility_reason"),
    deciderId: uuid("decider_id")
      .notNull()
      .references(() => users.id),
    howDecided: text("how_decided").$type<HowDecided>().notNull(),
    effectiveDate: date("effective_date"),
    reviewDate: date("review_date"),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "logbook_decisions_reversibility_check",
      sql`${table.reversibility} in (${sqlList(REVERSIBILITIES)})`,
    ),
    check("logbook_decisions_how_check", sql`${table.howDecided} in (${sqlList(HOW_DECIDED)})`),
  ],
);

/** How a decision ended: `recorded` for a logged decision, otherwise the end of a proposal. */
export const logbookOutcomes = pgTable(
  "logbook_outcomes",
  {
    entryId: uuid("entry_id")
      .primaryKey()
      .references(() => logbookEntries.id),
    result: text("result").$type<OutcomeResult>().notNull(),
    /** The decision text; empty for a rejected or withdrawn proposal. */
    finalText: text("final_text").notNull(),
    objectionHandling: text("objection_handling"),
    decidedById: uuid("decided_by_id")
      .notNull()
      .references(() => users.id),
    decidedOn: date("decided_on").notNull(),
    personalDataConfirmedAt: timestamptz("personal_data_confirmed_at").notNull(),
    createdAt: createdAt(),
  },
  (table) => [check("logbook_outcomes_result_check", sql`${table.result} in (${sqlList(OUTCOME_RESULTS)})`)],
);

/** A full copy of an update or learning after each save; revision 1 is the original. */
export const logbookRevisions = pgTable(
  "logbook_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    revision: integer("revision").notNull(),
    type: text("type").$type<EntryType>().notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    body: text("body").notNull(),
    rationale: text("rationale").notNull(),
    impact: text("impact").$type<Impact>(),
    teamId: uuid("team_id").references(() => teams.id),
    tagIds: jsonb("tag_ids").$type<string[]>().notNull(),
    affectedTeamIds: jsonb("affected_team_ids").$type<string[]>().notNull(),
    links: jsonb("links").$type<string[]>().notNull(),
    relatedEntryIds: jsonb("related_entry_ids").$type<string[]>().notNull(),
    editedById: uuid("edited_by_id")
      .notNull()
      .references(() => users.id),
    personalDataConfirmedAt: timestamptz("personal_data_confirmed_at").notNull(),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex("logbook_revisions_entry_revision_idx").on(table.entryId, table.revision)],
);

/** Corrections and additions to a published decision. */
export const logbookAddenda = pgTable(
  "logbook_addenda",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    text: text("text").notNull(),
    personalDataConfirmedAt: timestamptz("personal_data_confirmed_at").notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("logbook_addenda_entry_idx").on(table.entryId)],
);

/** What happened to an entry, for its history page. Append-only. */
export const logbookEvents = pgTable(
  "logbook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id),
    action: text("action").notNull(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    /** Ids, dates and short values; never long texts. */
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (table) => [index("logbook_events_entry_idx").on(table.entryId, table.createdAt)],
);

/** The process state of a proposal. Its reversibility and decider are in `logbook_decisions`. */
export const logbookProposals = pgTable(
  "logbook_proposals",
  {
    entryId: uuid("entry_id")
      .primaryKey()
      .references(() => logbookEntries.id),
    question: text("question").notNull(),
    feedbackDeadline: date("feedback_deadline").notNull(),
    objectionPeriodDays: integer("objection_period_days").notNull(),
    objectionRoundStartedAt: timestamptz("objection_round_started_at"),
    /** Set when the objection round starts. */
    objectionDeadline: date("objection_deadline"),
    currentVersion: integer("current_version").notNull().default(1),
    /** Set when the proposal becomes one-way; Gos given before do not count as consent. */
    goResetAt: timestamptz("go_reset_at"),
    /** When the proposal last became ready to decide; null while it is not. */
    readySince: timestamptz("ready_since"),
    updatedAt: updatedAt(),
  },
  (table) => [check("logbook_proposals_objection_period_check", sql`${table.objectionPeriodDays} >= 1`)],
);

export const logbookVersions = pgTable(
  "logbook_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    number: integer("number").notNull(),
    text: text("text").notNull(),
    changeNote: text("change_note"),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => users.id),
    /** Null only while the proposal is an unsubmitted draft. */
    personalDataConfirmedAt: timestamptz("personal_data_confirmed_at"),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex("logbook_versions_entry_number_idx").on(table.entryId, table.number)],
);

/** Questions, answers, feedback, Gos and objections on a proposal. */
export const logbookResponses = pgTable(
  "logbook_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => logbookEntries.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").$type<ResponseKind>().notNull(),
    /** The version the response refers to. A Go counts only for its version. */
    versionId: uuid("version_id")
      .notNull()
      .references(() => logbookVersions.id),
    text: text("text").notNull().default(""),
    /** An answer points to its question. */
    parentId: uuid("parent_id").references((): AnyPgColumn => logbookResponses.id),
    resolvedAt: timestamptz("resolved_at"),
    resolvedById: uuid("resolved_by_id").references(() => users.id),
    resolutionNote: text("resolution_note"),
    withdrawnAt: timestamptz("withdrawn_at"),
    personalDataConfirmedAt: timestamptz("personal_data_confirmed_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("logbook_responses_entry_idx").on(table.entryId, table.createdAt),
    index("logbook_responses_user_idx").on(table.userId),
    check("logbook_responses_kind_check", sql`${table.kind} in (${sqlList(RESPONSE_KINDS)})`),
  ],
);
