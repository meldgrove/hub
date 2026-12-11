import type { SQL } from "drizzle-orm";
import { config } from "../../config";
import { getSetting } from "../../core/settings";
import type { DbOrTx } from "../../db/client";
import { embed } from "./embeddings";
import { recovered, reportFailure, SemanticError } from "./errors";
import { madeFor, nearestDocuments, SETTING } from "./vectors";

/** A match by meaning: a document and the number of its nearest passage. */
export type Match = { documentId: string; passage: number; score: number };

/** How long embedding the query and searching the vectors may take together. */
const SEMANTIC_MS = 5_000;

/**
 * The documents nearest in meaning to `query`, best first, each once,
 * among those that match `where` (a condition on `knowledge_documents`).
 * None when search by meaning is off or the worker has not made the
 * vectors of the model yet, and none (logged) when the embedding service
 * or the search fails: search goes on by words alone.
 */
export async function semanticMatches(
  db: DbOrTx,
  query: string,
  limit: number,
  where: SQL | undefined,
  signal: AbortSignal,
): Promise<Match[]> {
  const semantic = config().semantic;
  if (!semantic || query.trim() === "") return [];
  if (!madeFor(await getSetting(db, SETTING), semantic.model)) return [];
  const started = Date.now();
  const within = AbortSignal.any([signal, AbortSignal.timeout(SEMANTIC_MS)]);
  try {
    const [vector] = await embed(semantic, [query], within, SEMANTIC_MS);
    const matches = await nearestDocuments(
      db,
      { vector: vector!, where, limit, minScore: semantic.minScore },
      SEMANTIC_MS - (Date.now() - started),
    );
    recovered("semantic-search");
    return matches;
  } catch (error) {
    if (!(error instanceof SemanticError)) throw error;
    reportFailure("semantic-search", error);
    return [];
  }
}

/** Reciprocal rank fusion's constant: how much the first places count more than the next. */
const RRF_K = 60;

/**
 * One list from the keyword and the meaning results. Precise keyword
 * results (an exact reference, or every word of the query) come first, in
 * their order: neighbours in meaning do not push past them. The rest are
 * ranked by reciprocal rank fusion: a document found both ways comes first,
 * and a list's first places count most. Without results by meaning, the
 * keyword order stays as it is.
 */
export function fuse<T>(
  fullText: T[],
  semantic: T[],
  keyOf: (result: T) => string,
  precise: (result: T) => boolean,
  limit: number,
): T[] {
  if (semantic.length === 0) return fullText.slice(0, limit);
  const entries = new Map<string, { result: T; precise: boolean; score: number; first: number }>();
  const add = (list: T[], offset: number, fromFullText: boolean) => {
    list.forEach((result, rank) => {
      const key = keyOf(result);
      const entry = entries.get(key);
      const score = 1 / (RRF_K + rank + 1);
      if (entry) entry.score += score;
      else
        entries.set(key, { result, precise: fromFullText && precise(result), score, first: offset + rank });
    });
  };
  add(fullText, 0, true);
  add(semantic, fullText.length, false);
  return [...entries.values()]
    .sort((a, b) =>
      a.precise || b.precise
        ? Number(b.precise) - Number(a.precise) || a.first - b.first
        : b.score - a.score || a.first - b.first,
    )
    .slice(0, limit)
    .map((entry) => entry.result);
}
