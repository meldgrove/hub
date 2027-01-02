import { sql } from "drizzle-orm";
import {
  customType,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/*
 * The shared index (`docs/architecture.md`, Search): what modules put in it
 * for search, by words and by meaning. A module's own tables stay the
 * record; the index is a copy that the worker keeps in step.
 */

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

/** Documents that changed and wait for the worker; modules add them in the transaction of the change. */
export const knowledgeQueue = pgTable(
  "knowledge_queue",
  {
    source: text("source").notNull(),
    key: text("key").notNull(),
    queuedAt: timestamptz("queued_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.source, table.key] }),
    index("knowledge_queue_queued_idx").on(table.queuedAt),
  ],
);

/** Private index fields, kept apart from the public facts of a document. */
export type SearchFacts = { teamId: string | null; supersededBy: string | null };

/**
 * Every document in the index, with who may read it (`readers`): search
 * finds a document only for them.
 */
export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The module it comes from. */
    source: text("source").notNull(),
    /** The module's ID for it. */
    key: text("key").notNull(),
    /**
     * The named collection it belongs to, e.g. `itkb` for the pages of a
     * Handbook space that bots ask for by that name (`sources`); null: none.
     */
    collection: text("collection"),
    type: text("type").notNull(),
    ref: text("ref"),
    title: text("title").notNull(),
    /** Where to open it: a path in the Hub (`/logbook/LB-12`) or the original's https address. */
    path: text("path").notNull(),
    summary: text("summary").notNull().default(""),
    body: text("body").notNull().default(""),
    status: text("status"),
    date: timestamptz("date"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown> & { _search?: SearchFacts }>()
      .notNull()
      .default({}),
    /**
     * Who may read it (`knowledge/readers.ts`): `everyone`, or `team:<id>`
     * and `person:<id>` keys. Sorted, each once.
     */
    readers: text("readers")
      .array()
      .notNull()
      .default(sql`'{everyone}'::text[]`),
    /** What the document says, hashed: an unchanged document keeps `updated_at` (and its vectors). */
    contentHash: text("content_hash").notNull(),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(ref, '') || ' ' || title), 'A') || setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('german', title), 'A') || setweight(to_tsvector('simple', summary), 'B') || setweight(to_tsvector('english', summary), 'B') || setweight(to_tsvector('german', summary), 'B') || setweight(to_tsvector('simple', left(body, 200000)), 'C') || setweight(to_tsvector('english', left(body, 200000)), 'C') || setweight(to_tsvector('german', left(body, 200000)), 'C')`,
    ),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    /** `updated_at` of the text `knowledge_passages` has vectors of; null: none yet. */
    vectorsUpdatedAt: timestamptz("vectors_updated_at"),
    /** Hash of what was embedded, so an unchanged text is not embedded again. */
    vectorsHash: text("vectors_hash"),
  },
  (table) => [
    uniqueIndex("knowledge_documents_source_key_idx").on(table.source, table.key),
    index("knowledge_documents_search_idx").using("gin", table.searchVector),
    index("knowledge_documents_ref_idx").on(sql`upper(${table.ref})`),
    index("knowledge_documents_readers_idx").using("gin", table.readers),
    index("knowledge_documents_vectors_due_idx")
      .on(table.updatedAt)
      .where(sql`${table.vectorsUpdatedAt} is distinct from ${table.updatedAt}`),
  ],
);
