import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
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
import type { GitRule, GitSkipped, GitSyncErrorDetails } from "@hub/shared/api/handbook/git";
import type { PageTypeDefinition, Properties, PropertyDefinition } from "@hub/shared/handbook/page";
import { users } from "../../db/schema/auth";
import { teams } from "../../db/schema/app";

/*
 * The Handbook (docs/handbook.md): spaces of Markdown pages with their
 * history, change sets, edit locks and uploads. People are `users`, teams
 * are `teams`. Search reads the pages through the shared index
 * (`knowledge.ts`).
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/** A knowledge base: pages, the people who edit them, and what their frontmatter may hold. */
export const spaces = pgTable("handbook_spaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** In URLs: /handbook/<slug>. */
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /** everyone, or teams (`handbook_space_teams`), as `SPACE_ACCESS`. */
  access: text("access").notNull().default("everyone"),
  /** pages, or git: read-only, its pages come from a GitHub repository (`handbook_git_sources`). */
  source: text("source").notNull().default("pages"),
  /**
   * Its name for bots (admins): its pages are in this collection of the
   * shared index, e.g. `itkb`, which bots ask for in `sources`. Null: none.
   */
  collection: text("collection"),
  properties: jsonb("properties").$type<PropertyDefinition[]>().notNull().default([]),
  pageTypes: jsonb("page_types").$type<PageTypeDefinition[]>().notNull().default([]),
  /** Archived spaces are read-only and hidden from lists. */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  ...timestamps,
});

/** A repository file as the last sync saw it (`handbook_git_sources.files`). */
export type GitFileState = {
  /** Its blob: an unchanged sha needs no download. */
  sha: string;
  /** Its page's path; null when it is no page (left out by the filters, or skipped). */
  path: string | null;
  /** Skipped only because another file has the same page path: it may take the path when that one goes. */
  collision?: true;
  /** Repository files and folders its relative links point to: its links follow when they become or stop being pages. */
  links?: string[];
  /** Repository images its page shows through the Hub: the readers of the page may load them. */
  images?: string[];
  /** The blobs of those images, by path: their ETag, so a browser asks GitHub again only when an image changed. */
  imageBlobs?: Record<string, string>;
};

/**
 * Where the pages of a space from GitHub come from (docs/handbook.md,
 * "Spaces from GitHub"), and the state of its sync (`git/sync.ts`).
 */
export const gitSources = pgTable("handbook_git_sources", {
  spaceId: uuid("space_id")
    .primaryKey()
    .references(() => spaces.id, { onDelete: "cascade" }),
  /** owner/name; always its default branch. */
  repository: text("repository").notNull(),
  /** Only files below this folder ("" for all). */
  directory: text("directory").notNull().default(""),
  /** Frontmatter rules: a file is a page when it matches one include rule (or there are none) and no exclude rule. */
  include: jsonb("include").$type<GitRule[]>().notNull().default([]),
  exclude: jsonb("exclude").$type<GitRule[]>().notNull().default([]),
  /** The last synced commit; null: sync everything. */
  commit: text("commit"),
  /** The default branch at the last look at the repository, for links to its files; null before the first. */
  branch: text("branch"),
  /** The Markdown files of the last sync, by repository path. */
  files: jsonb("files").$type<Record<string, GitFileState>>().notNull().default({}),
  /** The `IMPORT_VERSION` (`git/import.ts`) of the last sync; an older one reads every file again. */
  importVersion: integer("import_version").notNull().default(0),
  /** A push, a change of the settings or a person asked for a sync. */
  syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
  /** Last look at the repository (also when nothing changed or it failed). */
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  /** Last successful sync. */
  syncedAt: timestamp("synced_at", { withTimezone: true }),
  /** Why the last sync failed, in plain English words; null after a successful one. */
  error: text("error"),
  /** The same as a code (`GitHubError` codes, `sync_failed`), which the web app says in the person's language. */
  errorCode: text("error_code"),
  /** What the error names: the repository, GitHub's HTTP status. */
  errorDetails: jsonb("error_details").$type<GitSyncErrorDetails>(),
  /** Files the last sync could not take as pages (at most `MAX_GIT_SKIPPED`). */
  skipped: jsonb("skipped").$type<GitSkipped[]>().notNull().default([]),
  ...timestamps,
});

/** The teams a space with access "teams" is for. */
export const spaceTeams = pgTable(
  "handbook_space_teams",
  {
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.teamId] }),
    index("idx_handbook_space_teams_team").on(table.teamId),
  ],
);

/** Owners and editors of a space. Everyone else who may read it reads. */
export const spaceMembers = pgTable(
  "handbook_space_members",
  {
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** owner or editor (`@hub/shared/handbook/roles`). */
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.userId] }),
    index("idx_handbook_space_members_user").on(table.userId),
  ],
);

/**
 * The live version of each page. The file itself lives in `page_revisions`
 * (`current_revision`); the columns here are derived from it on every save.
 */
export const pages = pgTable(
  "handbook_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id"),
    /** Full path within the space, e.g. onboarding/laptop. */
    path: text("path").notNull(),
    position: integer("position").notNull().default(0),
    /** Number of the current revision. */
    revision: integer("revision").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("active"),
    type: text("type"),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    searchTerms: text("search_terms")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Every frontmatter value as stored (built-in and custom). */
    properties: jsonb("properties").$type<Properties>().notNull().default({}),
    /** The whole file of the current revision. */
    markdown: text("markdown").notNull(),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    /** In the trash since. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedById: uuid("deleted_by_id").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("uq_handbook_pages_space_path_live")
      .on(table.spaceId, table.path)
      .where(sql`${table.deletedAt} is null`),
    index("idx_handbook_pages_parent").on(table.parentId),
    index("idx_handbook_pages_space").on(table.spaceId),
    // Live drafts, which hide the pages below them (spaces/visibility.ts).
    index("idx_handbook_pages_live_drafts")
      .on(table.spaceId, table.path)
      .where(sql`${table.status} = 'draft' and ${table.deletedAt} is null`),
    index("idx_handbook_pages_tags").using("gin", table.tags),
    index("idx_handbook_pages_updated").on(table.updatedAt),
  ],
);

/** Every version of every page: full file, who, how, and through which change set. */
export const pageRevisions = pgTable(
  "handbook_page_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    /** save, move, delete or restore. */
    kind: text("kind").notNull(),
    path: text("path").notNull(),
    title: text("title").notNull(),
    markdown: text("markdown").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** web, mcp, merge, revert, restore or git (`@hub/shared/handbook/roles`). */
    via: text("via").notNull(),
    /** The AI app, e.g. "Claude". */
    clientName: text("client_name"),
    changeSetId: uuid("change_set_id"),
    /**
     * Readers could read this version: it was the newest one while the page was
     * no draft and not below one. Set when the next change comes
     * (`notePublished`); until then the page itself tells. Others are only for
     * those who see drafts (`Visibility.revisions`). Versions from before this
     * column count as published unless they were drafts (migration 0035).
     */
    published: boolean("published").notNull().default(false),
    message: text("message"),
    added: integer("added").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_handbook_page_revisions_number").on(table.pageId, table.number),
    index("idx_handbook_page_revisions_change_set").on(table.changeSetId),
    index("idx_handbook_page_revisions_created").on(table.createdAt),
    index("idx_handbook_page_revisions_unpublished")
      .on(table.pageId)
      .where(sql`not ${table.published}`),
  ],
);

/** Links from live pages to pages (backlinks, broken links). */
export const pageLinks = pgTable(
  "handbook_page_links",
  {
    fromPageId: uuid("from_page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    toSpaceSlug: text("to_space_slug").notNull(),
    toPath: text("to_path").notNull(),
    /** The page the link reaches now (also through a redirect); null: broken. */
    toPageId: uuid("to_page_id").references(() => pages.id, { onDelete: "set null" }),
  },
  (table) => [
    primaryKey({ columns: [table.fromPageId, table.toSpaceSlug, table.toPath] }),
    index("idx_handbook_page_links_to_page").on(table.toPageId),
    index("idx_handbook_page_links_to_path").on(table.toSpaceSlug, table.toPath),
  ],
);

/** Old paths of moved pages, so links and bookmarks keep working. */
export const redirects = pgTable(
  "handbook_redirects",
  {
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.spaceId, table.path] })],
);

/** Uploaded files (images, attachments), stored under FILES_DIR. */
export const files = pgTable(
  "handbook_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    /** File name under FILES_DIR. */
    storageKey: text("storage_key").notNull().unique(),
    uploadedById: uuid("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * When saved content (a page, change set, draft, comment or space
     * setting) first mentioned the file's URL; unused uploads are removed.
     */
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_handbook_files_space").on(table.spaceId),
    index("idx_handbook_files_unused")
      .on(table.createdAt)
      .where(sql`${table.usedAt} is null`),
  ],
);

/** Who edits a page in the web editor right now (docs/architecture.md, "Edit locks"). */
export const editLocks = pgTable("handbook_edit_locks", {
  pageId: uuid("page_id")
    .primaryKey()
    .references(() => pages.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Identifies one open editor; a takeover or another tab replaces it. */
  token: uuid("token").notNull(),
  acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull().defaultNow(),
  renewedAt: timestamp("renewed_at", { withTimezone: true }).notNull().defaultNow(),
  /** Last typing in the editor. */
  activityAt: timestamp("activity_at", { withTimezone: true }).notNull().defaultNow(),
  /** Who took the previous lock over, so its editor can say so. */
  takenOverFromUserId: uuid("taken_over_from_user_id").references(() => users.id, { onDelete: "set null" }),
  takenOverToken: uuid("taken_over_token"),
});

/** Unsaved text of the web editor, per person and page. */
export const drafts = pgTable(
  "handbook_drafts",
  {
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    markdown: text("markdown").notNull(),
    baseRevision: integer("base_revision").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.userId] })],
);

/** Proposed changes to pages of one space: the app's branch and pull request. */
export const changeSets = pgTable(
  "handbook_change_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").generatedAlwaysAsIdentity().notNull().unique(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** open, in_review, merged or closed. */
    status: text("status").notNull().default("open"),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** web or mcp: how the author worked. */
    channel: text("channel").notNull(),
    clientName: text("client_name"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    mergedAt: timestamp("merged_at", { withTimezone: true }),
    mergedById: uuid("merged_by_id").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** The change set this one reverts. */
    revertOfId: uuid("revert_of_id"),
    /** The change set that reverted this one. */
    revertedById: uuid("reverted_by_id"),
    ...timestamps,
  },
  (table) => [index("idx_handbook_change_sets_space_status").on(table.spaceId, table.status)],
);

/** One page's change in a change set. */
export const changeSetItems = pgTable(
  "handbook_change_set_items",
  {
    changeSetId: uuid("change_set_id")
      .notNull()
      .references(() => changeSets.id, { onDelete: "cascade" }),
    /** The live page, or the id the new page gets at merge. */
    pageId: uuid("page_id").notNull(),
    /** create, update or delete. */
    action: text("action").notNull(),
    /** The live revision the change started from; null for new pages. */
    baseRevision: integer("base_revision"),
    /** The path after the change; for deletes the live path. */
    path: text("path").notNull(),
    /** The proposed file; null for deletes. */
    markdown: text("markdown"),
    /**
     * The proposed file makes the page a draft. Such a change set is only for
     * those who see drafts (spaces/visibility.ts), like the draft itself.
     * Every write of `markdown` sets it with `proposesDraft` (changes/model.ts).
     */
    draft: boolean("draft").notNull().default(false),
    updatedById: uuid("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.changeSetId, table.pageId] }),
    // The page view lists the open change sets of a page.
    index("idx_handbook_change_set_items_page").on(table.pageId),
  ],
);

/** The timeline of a change set: edits, comments and status changes. */
export const changeSetEvents = pgTable(
  "handbook_change_set_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    changeSetId: uuid("change_set_id")
      .notNull()
      .references(() => changeSets.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    clientName: text("client_name"),
    body: text("body"),
    pageId: uuid("page_id"),
    pagePath: text("page_path"),
    pageTitle: text("page_title"),
    /** About a page only those who see drafts may see (`hidesFromReaders`); left out for everyone else. */
    hidden: boolean("hidden").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_handbook_change_set_events_change_set").on(table.changeSetId, table.createdAt)],
);
