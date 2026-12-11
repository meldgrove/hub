import { createHash } from "node:crypto";
import { z } from "zod";
import type { SemanticConfig } from "../../config";
import { SemanticError } from "./errors";
import { requestJson } from "./http";

/*
 * The few calls of Qdrant's REST API that search by meaning needs. A point
 * is one passage of a document: its vector, and as payload only the
 * document's ID, source and readers (`../readers.ts`) and the passage's
 * number. Texts stay in PostgreSQL.
 */

export type PointPayload = {
  document_id: string;
  source: string;
  /** Who may read the document, as the index stores it: search filters by it. */
  readers: string[];
  passage: number;
};

export type Point = { id: string; vector: number[]; payload: PointPayload };

/** A Qdrant filter: conditions that must all, or of which one must, hold. */
export type Filter = { must?: Condition[]; must_not?: Condition[] };
type Condition =
  | { key: string; match: { value: string } | { any: readonly string[] } }
  | { key: string; range: { gte: number } }
  | { is_empty: { key: string } };

/** The collection of a model: a new model gets a new collection. */
export function collectionName(model: string): string {
  const slug = model
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  const hash = createHash("sha256").update(model).digest("hex").slice(0, 8);
  return `hub_${slug}_${hash}`;
}

/** A point's ID: the same for the same passage of the same document, so writing it again replaces it. */
export function pointId(documentId: string, passage: number): string {
  const hex = createHash("sha256").update(`${documentId}:${passage}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const envelope = z.object({ result: z.unknown() });

async function call<T extends z.ZodType>(
  semantic: SemanticConfig,
  method: string,
  path: string,
  body: unknown,
  result: T,
  signal: AbortSignal,
  timeoutMs = 30_000,
): Promise<z.infer<T>> {
  const answer = envelope.safeParse(
    await requestJson(
      "Qdrant",
      `${semantic.qdrantUrl}${path}`,
      {
        method,
        body,
        headers: semantic.qdrantApiKey ? { "api-key": semantic.qdrantApiKey } : {},
      },
      signal,
      timeoutMs,
    ),
  );
  const parsed = answer.success ? result.safeParse(answer.data.result) : null;
  if (!parsed?.success) throw new SemanticError("Qdrant sent an answer the Hub does not understand");
  return parsed.data as z.infer<T>;
}

const collectionPath = (name: string) => `/collections/${encodeURIComponent(name)}`;

export async function collectionExists(semantic: SemanticConfig, name: string, signal: AbortSignal) {
  const result = await call(
    semantic,
    "GET",
    `${collectionPath(name)}/exists`,
    undefined,
    z.object({ exists: z.boolean() }),
    signal,
  );
  return result.exists;
}

/** Removes a collection; nothing happens when there is none. */
export async function deleteCollection(semantic: SemanticConfig, name: string, signal: AbortSignal) {
  if (!(await collectionExists(semantic, name, signal))) return;
  await call(semantic, "DELETE", collectionPath(name), undefined, z.unknown(), signal, 120_000);
}

/** A collection for vectors of `size` (cosine similarity), with the payload indexes that filters use. */
export async function createCollection(
  semantic: SemanticConfig,
  name: string,
  size: number,
  signal: AbortSignal,
) {
  await call(
    semantic,
    "PUT",
    collectionPath(name),
    { vectors: { size, distance: "Cosine" } },
    z.unknown(),
    signal,
    120_000,
  );
  const fields = {
    document_id: "keyword",
    source: "keyword",
    readers: "keyword",
    passage: "integer",
  } as const;
  for (const [field, schema] of Object.entries(fields)) {
    await createPayloadIndex(semantic, name, field, schema, signal);
  }
}

/** An index of a payload field, for filters; nothing changes when it exists. */
export async function createPayloadIndex(
  semantic: SemanticConfig,
  name: string,
  field: string,
  schema: "keyword" | "integer",
  signal: AbortSignal,
) {
  await call(
    semantic,
    "PUT",
    `${collectionPath(name)}/index?wait=true`,
    { field_name: field, field_schema: schema },
    z.unknown(),
    signal,
    120_000,
  );
}

/** Sets payload fields of the points that match `filter`. */
export async function setPayload(
  semantic: SemanticConfig,
  name: string,
  payload: Partial<PointPayload>,
  filter: Filter,
  signal: AbortSignal,
) {
  await call(
    semantic,
    "POST",
    `${collectionPath(name)}/points/payload?wait=true`,
    { payload, filter },
    z.unknown(),
    signal,
    120_000,
  );
}

export async function upsertPoints(
  semantic: SemanticConfig,
  name: string,
  points: Point[],
  signal: AbortSignal,
) {
  if (points.length === 0) return;
  await call(
    semantic,
    "PUT",
    `${collectionPath(name)}/points?wait=true`,
    { points },
    z.unknown(),
    signal,
    120_000,
  );
}

export async function deletePoints(
  semantic: SemanticConfig,
  name: string,
  filter: Filter,
  signal: AbortSignal,
) {
  await call(
    semantic,
    "POST",
    `${collectionPath(name)}/points/delete?wait=true`,
    { filter },
    z.unknown(),
    signal,
    120_000,
  );
}

export async function countPoints(
  semantic: SemanticConfig,
  name: string,
  filter: Filter,
  signal: AbortSignal,
) {
  const result = await call(
    semantic,
    "POST",
    `${collectionPath(name)}/points/count`,
    { filter, exact: true },
    z.object({ count: z.number() }),
    signal,
  );
  return result.count;
}

const groupsSchema = z.object({
  groups: z.array(
    z.object({
      id: z.union([z.string(), z.number()]),
      hits: z.array(
        z.object({ score: z.number(), payload: z.object({ passage: z.number().int() }).nullish() }),
      ),
    }),
  ),
});

/**
 * The documents nearest to `vector`, each once by its nearest passage,
 * best first. A missing collection (the worker has not made it yet) has none.
 */
export async function nearestDocuments(
  semantic: SemanticConfig,
  name: string,
  query: { vector: number[]; filter: Filter; limit: number; minScore: number },
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ documentId: string; passage: number; score: number }[]> {
  let result: z.infer<typeof groupsSchema>;
  try {
    result = await call(
      semantic,
      "POST",
      `${collectionPath(name)}/points/query/groups`,
      {
        query: query.vector,
        filter: query.filter,
        group_by: "document_id",
        group_size: 1,
        limit: query.limit,
        with_payload: ["passage"],
        ...(query.minScore > 0 ? { score_threshold: query.minScore } : {}),
      },
      groupsSchema,
      signal,
      timeoutMs,
    );
  } catch (error) {
    if (error instanceof SemanticError && error.status === 404) return [];
    throw error;
  }
  // Document IDs are UUIDs; anything else (a point the Hub did not write) is left out.
  return result.groups.flatMap((group) => {
    const hit = group.hits[0];
    const documentId = String(group.id);
    return hit && UUID.test(documentId)
      ? [{ documentId, passage: hit.payload?.passage ?? 0, score: hit.score }]
      : [];
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
