import { and, eq, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { knowledgeDocuments, knowledgeQueue, type SearchFacts } from "../db/schema";
import type { Readers } from "./readers";

/*
 * How a module puts its documents in the shared index (`docs/architecture.md`,
 * Search): it names a `KnowledgeSource` in its `ServerModule`, and calls
 * `noteChanged` in the transaction of every change.
 */

export type DocumentFacts = Record<string, string | number | boolean | null | string[]>;

/** A document as the index stores it. */
export type SourceDocument = {
  /** The source's kind of document, e.g. `decision`. */
  type: string;
  /** A short reference people use, e.g. `LB-12`. */
  ref: string | null;
  title: string;
  /**
   * Where to open it: a path in the Hub (`/logbook/LB-12`), or the https
   * address of its original for a document from outside the Hub.
   */
  path: string;
  /**
   * A named collection it belongs to as well, e.g. `itkb` for the pages of
   * a Handbook space (`handbook_spaces.collection`): bots ask for it by
   * that name, like a module ID (`sources`), and see it as the result's
   * source. Left out: none.
   */
  collection?: string | null;
  summary: string;
  /** The rest of its text: searched, embedded, and what `fetch` returns. */
  body: string;
  status: string | null;
  /** When it happened or last changed. */
  date: Date | null;
  /** Short facts, e.g. the team. */
  metadata: DocumentFacts;
  /** For search only. The owning team and the key of a replacement in this source. */
  search?: SearchFacts;
  /**
   * Who may read it: every member, or only some teams and people. Search,
   * AI apps and bots find and open it only for them.
   */
  readers: Readers;
};

export type KnowledgeSource = {
  /** Raise it when `document` returns something new: every document is read again. */
  version: number;
  /**
   * The document as its readers see it; null when it is gone or for nobody
   * to find (a draft): then it leaves the index.
   */
  document(db: DbOrTx, key: string): Promise<SourceDocument | null>;
  /** The keys of every document, for the first index and after a new `version`. */
  keys(db: DbOrTx): Promise<string[]>;
};

/**
 * Queues a document of `source` (the module's ID) for the index. Call it in
 * the transaction of the change: the worker reads the document after the
 * change commits, so the index never misses one.
 *
 * `narrowsAccess`: the change may take readers away (a restricted space, a
 * removed member or a deleted document). Search
 * filters by the readers the index stored, so the document then has no
 * readers until the worker stores the new ones; otherwise those who lost
 * access would still find and read it until then.
 */
export async function noteChanged(
  db: DbOrTx,
  source: string,
  key: string,
  options: { narrowsAccess?: boolean } = {},
) {
  await db
    .insert(knowledgeQueue)
    .values({ source, key, queuedAt: sql`clock_timestamp()` })
    .onConflictDoUpdate({
      target: [knowledgeQueue.source, knowledgeQueue.key],
      set: { queuedAt: sql`clock_timestamp()` },
    });
  if (options.narrowsAccess) {
    await db
      .update(knowledgeDocuments)
      .set({ readers: [] })
      .where(and(eq(knowledgeDocuments.source, source), eq(knowledgeDocuments.key, key)));
  }
}
