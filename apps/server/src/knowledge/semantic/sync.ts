import { createHash } from "node:crypto";
import { asc, inArray, sql } from "drizzle-orm";
import { config, type SemanticConfig } from "../../config";
import { deleteSetting, getSetting, putSetting } from "../../core/settings";
import type { Db } from "../../db/client";
import { knowledgeDocuments, knowledgeVectorRemovals } from "../../db/schema";
import { logger } from "../../logger";
import { embed } from "./embeddings";
import { recovered, reportFailure, SemanticError } from "./errors";
import { EVERYONE } from "../readers";
import { PASSAGES_VERSION, embeddingText, passagesOf } from "./passages";
import {
  collectionExists,
  collectionName,
  createCollection,
  createPayloadIndex,
  deleteCollection,
  deletePoints,
  pointId,
  setPayload,
  upsertPoints,
  type Point,
} from "./qdrant";

/*
 * Keeps Qdrant in step with the index (docs/architecture.md, Search).
 * PostgreSQL stays the record: a document is due while its
 * `vectors_updated_at` differs from its `updated_at`, and removed documents
 * wait in `knowledge_vector_removals` (noted in the transaction that
 * removes them). Each document is marked done only after Qdrant has its
 * vectors, so a run cut short by a restart just leaves the rest due.
 */

/** Documents embedded per round. */
const ROUND = 16;
/** A run stops after this long; the next one goes on. */
const RUN_MS = 10 * 60_000;
const SETTING = "semantic";

type Due = {
  id: string;
  source: string;
  readers: string[];
  ref: string | null;
  title: string;
  summary: string;
  body: string;
  vectorsHash: string | null;
  /** `updated_at` as PostgreSQL writes it (microseconds), to compare exactly. */
  seen: string;
};

/**
 * Points written before documents had readers have none; every document
 * was for everyone then. They get `everyone` once, before any point with
 * other readers is written, and the field its index.
 */
async function addReaders(semantic: SemanticConfig, name: string, signal: AbortSignal) {
  await createPayloadIndex(semantic, name, "readers", "keyword", signal);
  await setPayload(
    semantic,
    name,
    { readers: [EVERYONE] },
    { must: [{ is_empty: { key: "readers" } }] },
    signal,
  );
  logger.info({ collection: name }, "semantic index: readers added to existing points");
}

/**
 * The collection is trusted only when the settings say the worker made it
 * for this model and Qdrant still has it; otherwise it starts over: a new
 * collection, every document due again.
 */
async function collectionFor(db: Db, semantic: SemanticConfig, signal: AbortSignal): Promise<string> {
  const name = collectionName(semantic.model);
  const stored = await getSetting(db, SETTING);
  if (stored?.collection === name && (await collectionExists(semantic, name, signal))) {
    if (stored.readers !== true) await addReaders(semantic, name, signal);
    // On again after a pause: the removals and changes noted meanwhile follow.
    if (stored.offSince !== undefined || stored.readers !== true) {
      await putSetting(db, SETTING, {
        collection: name,
        model: semantic.model,
        size: stored.size,
        readers: true,
      });
    }
    return name;
  }
  const [probe] = await embed(semantic, ["Hub"], signal);
  // Every document due again before Qdrant changes: a run cut short after the
  // new collection exists still leaves them due.
  await db.delete(knowledgeVectorRemovals);
  await db.update(knowledgeDocuments).set({ vectorsUpdatedAt: null, vectorsHash: null });
  if (typeof stored?.collection === "string" && stored.collection !== name) {
    await deleteCollection(semantic, stored.collection, signal);
  }
  // Not trusted until it is made whole (with its payload indexes).
  if (stored) await deleteSetting(db, SETTING);
  await deleteCollection(semantic, name, signal);
  await createCollection(semantic, name, probe!.length, signal);
  await putSetting(db, SETTING, {
    collection: name,
    model: semantic.model,
    size: probe!.length,
    readers: true,
  });
  logger.info({ collection: name, size: probe!.length }, "semantic index created");
  return name;
}

/** Removes the vectors of removed documents. */
async function removeVectors(db: Db, semantic: SemanticConfig, collection: string, signal: AbortSignal) {
  let removed = 0;
  for (;;) {
    const rows = await db
      .select({ documentId: knowledgeVectorRemovals.documentId })
      .from(knowledgeVectorRemovals)
      .orderBy(asc(knowledgeVectorRemovals.createdAt))
      .limit(500);
    if (rows.length === 0) return removed;
    const ids = rows.map((row) => row.documentId);
    await deletePoints(semantic, collection, { must: [{ key: "document_id", match: { any: ids } }] }, signal);
    await db.delete(knowledgeVectorRemovals).where(inArray(knowledgeVectorRemovals.documentId, ids));
    removed += ids.length;
  }
}

/**
 * What Qdrant holds of a document. Its readers count unless they are
 * everyone (as for every document before readers existed), so a change of
 * who may read it writes its points again.
 */
function hashOf(semantic: SemanticConfig, document: Due, texts: string[]): string {
  const forEveryone = document.readers.length === 1 && document.readers[0] === EVERYONE;
  const parts = [semantic.model, PASSAGES_VERSION, document.source, texts];
  return createHash("sha256")
    .update(JSON.stringify(forEveryone ? parts : [...parts, document.readers]))
    .digest("hex");
}

/** Marks a document done, unless it changed meanwhile (then it stays due). */
async function markDone(db: Db, document: Due, hash: string) {
  await db
    .update(knowledgeDocuments)
    .set({ vectorsUpdatedAt: sql`${knowledgeDocuments.updatedAt}`, vectorsHash: hash })
    .where(
      sql`${knowledgeDocuments.id} = ${document.id} and ${knowledgeDocuments.updatedAt} = ${document.seen}::timestamptz`,
    );
}

async function dueDocuments(db: Db): Promise<Due[]> {
  return db
    .select({
      id: knowledgeDocuments.id,
      source: knowledgeDocuments.source,
      readers: knowledgeDocuments.readers,
      ref: knowledgeDocuments.ref,
      title: knowledgeDocuments.title,
      summary: knowledgeDocuments.summary,
      body: knowledgeDocuments.body,
      vectorsHash: knowledgeDocuments.vectorsHash,
      seen: sql<string>`${knowledgeDocuments.updatedAt}::text`,
    })
    .from(knowledgeDocuments)
    .where(sql`${knowledgeDocuments.vectorsUpdatedAt} is distinct from ${knowledgeDocuments.updatedAt}`)
    .orderBy(asc(knowledgeDocuments.updatedAt))
    .limit(ROUND);
}

/** Embeds the due documents one round at a time; returns how many were embedded and how many were unchanged. */
async function embedDue(db: Db, semantic: SemanticConfig, collection: string, signal: AbortSignal) {
  const started = Date.now();
  let embedded = 0;
  let unchanged = 0;
  while (!signal.aborted && Date.now() - started < RUN_MS) {
    const due = await dueDocuments(db);
    if (due.length === 0) break;
    const work: { document: Due; texts: string[]; hash: string }[] = [];
    for (const document of due) {
      const texts = passagesOf(document).map((passage) => embeddingText(document, passage));
      const hash = hashOf(semantic, document, texts);
      if (hash === document.vectorsHash) {
        await markDone(db, document, hash);
        unchanged += 1;
      } else {
        work.push({ document, texts, hash });
      }
    }
    if (work.length === 0) continue;
    // Qdrant is about to change: the stored hash no longer says what it holds
    // until `markDone` (a document sent back to its old text meanwhile is embedded again).
    await db
      .update(knowledgeDocuments)
      .set({ vectorsHash: null })
      .where(
        inArray(
          knowledgeDocuments.id,
          work.map((entry) => entry.document.id),
        ),
      );
    const vectors = await embed(
      semantic,
      work.flatMap((entry) => entry.texts),
      signal,
    );
    let next = 0;
    for (const { document, texts, hash } of work) {
      const points: Point[] = texts.map((_, passage) => ({
        id: pointId(document.id, passage),
        vector: vectors[next + passage]!,
        payload: { document_id: document.id, source: document.source, readers: document.readers, passage },
      }));
      next += texts.length;
      await upsertPoints(semantic, collection, points, signal);
      // Passages the document no longer has.
      await deletePoints(
        semantic,
        collection,
        {
          must: [
            { key: "document_id", match: { value: document.id } },
            { key: "passage", range: { gte: texts.length } },
          ],
        },
        signal,
      );
      await markDone(db, document, hash);
      embedded += 1;
    }
  }
  return { embedded, unchanged };
}

/**
 * Part of the index job: removes the vectors of removed documents, then
 * embeds the documents that are new or changed. A failing Qdrant or
 * embedding service is logged, and the next run goes on where this one
 * stopped.
 */
export async function syncVectors(db: Db, signal: AbortSignal) {
  const semantic = config().semantic;
  if (!semantic) {
    await whileOff(db);
    return;
  }
  try {
    const collection = await collectionFor(db, semantic, signal);
    const removed = await removeVectors(db, semantic, collection, signal);
    const { embedded, unchanged } = await embedDue(db, semantic, collection, signal);
    if (removed + embedded > 0) logger.info({ removed, embedded, unchanged }, "semantic index updated");
    recovered("semantic-sync");
  } catch (error) {
    if (!(error instanceof SemanticError)) throw error;
    reportFailure("semantic-sync", error);
  }
}

/** How long Qdrant's collection stays trusted while search by meaning is off. */
const PAUSE_DAYS = 30;

/**
 * Search by meaning is off. Never set up: nothing in Qdrant waits for the
 * removals. Off for a while (a deploy without its settings): the removals
 * wait, so turning it on again goes on where it stopped. Off for longer
 * than PAUSE_DAYS: the collection is forgotten (a later start makes a new
 * one) and the removals need not wait.
 */
async function whileOff(db: Db) {
  const stored = await getSetting(db, SETTING);
  if (!stored) {
    await db.delete(knowledgeVectorRemovals);
    return;
  }
  const offSince = typeof stored.offSince === "string" ? Date.parse(stored.offSince) : Number.NaN;
  if (Number.isNaN(offSince)) {
    await putSetting(db, SETTING, { ...stored, offSince: new Date().toISOString() });
  } else if (Date.now() - offSince > PAUSE_DAYS * 86_400_000) {
    await deleteSetting(db, SETTING);
    await db.delete(knowledgeVectorRemovals);
  }
}
