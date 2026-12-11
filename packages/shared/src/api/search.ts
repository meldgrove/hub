import { z } from "zod";

/*
 * Search across the Hub: the documents modules put in the shared index
 * (Logbook entries so far), by words and, with Qdrant, by meaning.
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

/** A document's ID across the Hub: `<source>:<key>`, e.g. `logbook:<entry id>`. */
export const documentIdSchema = z
  .string()
  .max(300)
  .regex(/^[a-z][a-z0-9-]{0,39}:[^\s:][^\s]{0,255}$/, "Not a document ID");

const documentBase = z.object({
  id: z.string(),
  /** The module the document comes from. */
  source: z.string(),
  /** The source's kind of document, e.g. `decision`. */
  type: z.string(),
  /** Its short reference, e.g. `LB-12`; null when it has none. */
  ref: z.string().nullable(),
  title: z.string(),
  /** Where it is in the Hub, e.g. `/logbook/LB-12`. */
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
