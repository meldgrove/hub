import { config } from "../../config";
import { embed } from "./embeddings";
import { recovered, reportFailure, SemanticError } from "./errors";
import { collectionName, nearestDocuments, type Filter } from "./qdrant";

/**
 * What a search reads: the sources it leaves out (`hidden`: modules that
 * are off), when set the only ones it reads, and the keys its viewer holds
 * (`../readers.ts`).
 */
export type Scope = { hidden: string[]; only: string[] | null; readers: readonly string[] };

/** A match by meaning: a document and the number of its nearest passage. */
export type Match = { documentId: string; passage: number; score: number };

/** How long embedding the query and asking Qdrant may take together. */
const SEMANTIC_MS = 5_000;

/**
 * The documents nearest in meaning to `query`, best first, each once,
 * within `scope`. None when search by meaning is off, and none (logged)
 * when Qdrant or the embedding service fails: search goes on by words
 * alone. The caller still reads every document from PostgreSQL.
 */
export async function semanticMatches(
  query: string,
  limit: number,
  scope: Scope,
  signal: AbortSignal,
): Promise<Match[]> {
  const semantic = config().semantic;
  if (!semantic || query.trim() === "") return [];
  const within = AbortSignal.any([signal, AbortSignal.timeout(SEMANTIC_MS)]);
  const filter: Filter = {
    ...(scope.hidden.length > 0 ? { must_not: [{ key: "source", match: { any: scope.hidden } }] } : {}),
    must: [
      { key: "readers", match: { any: scope.readers } },
      ...(scope.only ? [{ key: "source", match: { any: scope.only } }] : []),
    ],
  };
  try {
    const [vector] = await embed(semantic, [query], within, SEMANTIC_MS);
    const matches = await nearestDocuments(
      semantic,
      collectionName(semantic.model),
      { vector: vector!, filter, limit, minScore: semantic.minScore },
      within,
      SEMANTIC_MS,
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
