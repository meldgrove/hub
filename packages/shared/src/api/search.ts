import { z } from "zod";

/*
 * Search across the Hub: the documents modules put in the shared index
 * (Logbook entries, Handbook pages, projects and tasks), by words and, with
 * pgvector, by meaning.
 */

/** Around the words a result matched, in `snippet`. Shown highlighted; never in a document's own text. */
export const HIGHLIGHT_START = "\u0002";
export const HIGHLIGHT_END = "\u0003";

/** Longest snippet, in characters. */
export const MAX_SNIPPET = 320;

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(500),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

/**
 * The name of a source of the shared index (a module ID, e.g. `logbook`) or
 * of a collection (e.g. `itkb`, a Handbook space's name for bots).
 */
export const KNOWLEDGE_SOURCE_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

/** A document's ID across the Hub: `<source>:<key>`, e.g. `logbook:<entry id>`. */
export const documentIdSchema = z
  .string()
  .max(300)
  .regex(/^[a-z][a-z0-9-]{0,39}:[^\s:][^\s]{0,255}$/, "Not a document ID");

/** Whether a document's `path` is the address of its original outside the Hub. */
export const isExternalPath = (path: string) => /^https?:\/\//i.test(path);

const documentBase = z.object({
  id: z.string(),
  /** The module the document comes from. */
  source: z.string(),
  /** The source's kind of document, e.g. `decision`. */
  type: z.string(),
  /** Its short reference, e.g. `LB-12`; null when it has none. */
  ref: z.string().nullable(),
  title: z.string(),
  /**
   * Where to open it: a path in the Hub (`/logbook/LB-12`), or the address
   * of its original for a document from outside the Hub.
   */
  path: z.string(),
  status: z.string().nullable(),
  /** When it happened or last changed (ISO 8601). */
  date: z.string().nullable(),
});

export const searchHitSchema = documentBase.extend({
  /** The words that matched (between HIGHLIGHT_START and HIGHLIGHT_END) or the passage found by meaning. */
  snippet: z.string(),
});
export type SearchHit = z.infer<typeof searchHitSchema>;

export const searchResultsSchema = z.object({
  items: z.array(searchHitSchema),
  /** Whether search by meaning took part. */
  semantic: z.boolean(),
});
export type SearchResults = z.infer<typeof searchResultsSchema>;

export const documentMetadataValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string()),
]);

export const knowledgeDocumentSchema = documentBase.extend({
  summary: z.string(),
  body: z.string(),
  /** Short facts, e.g. the team or the effective date. */
  metadata: z.record(z.string(), documentMetadataValueSchema),
});
export type KnowledgeDocument = z.infer<typeof knowledgeDocumentSchema>;
