import { createHash } from "node:crypto";
import { and, asc, eq, notInArray, sql, type SQL } from "drizzle-orm";
import { getSetting, putSetting } from "../core/settings";
import type { Db, DbOrTx } from "../db/client";
import { isDatabaseUnavailable } from "../db/outage";
import { knowledgeDocuments, knowledgeQueue } from "../db/schema";
import { logger } from "../logger";
import { syncVectors } from "./semantic/sync";
import { readerKeys } from "./readers";
import type { KnowledgeSource, SourceDocument } from "./source";

/*
 * The worker's index job (every minute): reads the queued documents from
 * their modules into `knowledge_documents`, then embeds the new and changed
 * ones (search by meaning). A module's tables stay the record.
 */

/** The most text of a document the index keeps. */
export const MAX_BODY = 100_000;
/** Queue rows read per round. */
const ROUND = 100;
/** A run stops reading the queue after this long; the next one goes on. */
const RUN_MS = 5 * 60_000;
const SETTING = "knowledge";

/** The index keeps a document of `source` as this. */
function valuesOf(source: string, key: string, document: SourceDocument) {
  const body = document.body.slice(0, MAX_BODY);
  const collection = document.collection ?? null;
  const content = {
    type: document.type,
    ref: document.ref,
    title: document.title,
    path: document.path,
    summary: document.summary,
    body,
    status: document.status,
    date: document.date,
    // Keep search-only keys together, separate from the public facts returned by getDocument.
    metadata: document.search ? { ...document.metadata, _search: document.search } : document.metadata,
    readers: readerKeys(document.readers),
    // Only when set, so documents without one keep the hash they had.
    ...(collection !== null ? { collection } : {}),
  };
  const contentHash = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  return { source, key, ...content, collection, contentHash };
}

/**
 * Stores a document; an unchanged one keeps its `updated_at`, so it is not
 * embedded again. Its readers are written also when nothing else changed:
 * `noteChanged` empties them when access may narrow.
 */
async function storeDocument(db: DbOrTx, source: string, key: string, document: SourceDocument) {
  const values = valuesOf(source, key, document);
  const changed = sql`${knowledgeDocuments.contentHash} is distinct from excluded.content_hash`;
  await db
    .insert(knowledgeDocuments)
    .values(values)
    .onConflictDoUpdate({
      target: [knowledgeDocuments.source, knowledgeDocuments.key],
      set: {
        ...values,
        updatedAt: sql`case when ${changed} then clock_timestamp() else ${knowledgeDocuments.updatedAt} end`,
      },
      setWhere: sql`${changed} or ${knowledgeDocuments.readers} is distinct from excluded.readers`,
    });
}

/** Removes documents; their vectors go with them. */
async function removeDocuments(db: DbOrTx, condition: SQL) {
  const removed = await db
    .delete(knowledgeDocuments)
    .where(condition)
    .returning({ id: knowledgeDocuments.id });
  return removed.length;
}

/**
 * A source that is new, or has a new `version`, gets all its documents
 * queued (and those the index has, so the gone ones leave). Documents of a
 * source that no longer exists leave the index.
 */
async function prepareSources(db: Db, sources: Map<string, KnowledgeSource>) {
  const stored = (await getSetting(db, SETTING))?.versions;
  const versions: Record<string, unknown> =
    stored && typeof stored === "object" ? { ...(stored as Record<string, unknown>) } : {};
  let changed = false;
  for (const [name, source] of sources) {
    if (versions[name] === source.version) continue;
    const keys = await source.keys(db);
    const known = await db
      .select({ key: knowledgeDocuments.key })
      .from(knowledgeDocuments)
      .where(eq(knowledgeDocuments.source, name));
    const all = [...new Set([...keys, ...known.map((row) => row.key)])];
    for (let start = 0; start < all.length; start += 1000) {
      await db
        .insert(knowledgeQueue)
        .values(all.slice(start, start + 1000).map((key) => ({ source: name, key })))
        .onConflictDoNothing();
    }
    versions[name] = source.version;
    changed = true;
    logger.info({ source: name, documents: all.length }, "knowledge source queued for the index");
  }
  const names = [...sources.keys()];
  const gone = await removeDocuments(
    db,
    names.length > 0 ? notInArray(knowledgeDocuments.source, names) : sql`true`,
  );
  if (gone > 0) logger.info({ documents: gone }, "documents of removed sources left the index");
  for (const name of Object.keys(versions)) {
    if (!sources.has(name)) {
      delete versions[name];
      changed = true;
    }
  }
  if (changed) await putSetting(db, SETTING, { versions });
}

type Queued = { source: string; key: string; queuedAt: string };
const RETRY_MS = 5 * 60_000;
// Only the delay lives in this worker. A restart can safely retry every queued version.
let delayed: (Queued & { until: number })[] = [];

function readyDocuments() {
  const now = Date.now();
  delayed = delayed.filter((row) => row.until > now);
  if (!delayed.length) return undefined;
  // Filter before LIMIT so even a full round of failed documents cannot hide a new edit.
  return sql`(${knowledgeQueue.source}, ${knowledgeQueue.key}, ${knowledgeQueue.queuedAt}) not in (
    select source, key, "queuedAt" from jsonb_to_recordset(${JSON.stringify(delayed)}::jsonb)
      as failed(source text, key text, "queuedAt" timestamptz)
  )`;
}

async function indexOne(db: Db, sources: Map<string, KnowledgeSource>, row: Queued) {
  const source = sources.get(row.source);
  const document = source ? await source.document(db, row.key) : null;
  await db.transaction(async (tx) => {
    // Queued again meanwhile: it stays, and the next round reads the newer
    // state. What was read is then out of date: storing it could give
    // back readers that a change has just taken away (noteChanged).
    const taken = await tx
      .delete(knowledgeQueue)
      .where(
        and(
          eq(knowledgeQueue.source, row.source),
          eq(knowledgeQueue.key, row.key),
          sql`${knowledgeQueue.queuedAt} = ${row.queuedAt}::timestamptz`,
        ),
      )
      .returning({ key: knowledgeQueue.key });
    if (taken.length === 0) return;
    if (document) await storeDocument(tx, row.source, row.key, document);
    else
      await removeDocuments(
        tx,
        sql`${knowledgeDocuments.source} = ${row.source} and ${knowledgeDocuments.key} = ${row.key}`,
      );
  });
}

/** Reads the queued documents into the index; returns how many it read. */
export async function processQueue(
  db: Db,
  sources: Map<string, KnowledgeSource>,
  signal: AbortSignal,
  maxRounds = Infinity,
) {
  const started = Date.now();
  let read = 0;
  for (let round = 0; round < maxRounds && !signal.aborted && Date.now() - started < RUN_MS; round++) {
    const rows = await db
      .select({
        source: knowledgeQueue.source,
        key: knowledgeQueue.key,
        // As PostgreSQL writes it (microseconds), to compare exactly.
        queuedAt: sql<string>`${knowledgeQueue.queuedAt}::text`,
      })
      .from(knowledgeQueue)
      .where(readyDocuments())
      .orderBy(asc(knowledgeQueue.queuedAt))
      .limit(ROUND);
    if (rows.length === 0) break;
    for (const row of rows) {
      if (signal.aborted) break;
      try {
        await indexOne(db, sources, row);
        read += 1;
      } catch (error) {
        // A broad failure belongs to the job monitor. Bound the worker's retry list.
        if (isDatabaseUnavailable(error) || delayed.length >= 1000) throw error;
        delayed.push({ ...row, until: Date.now() + RETRY_MS });
        logger.warn({ err: error, source: row.source, key: row.key }, "could not index document, will retry");
      }
    }
  }
  return read;
}

/** The index job: queued documents into the index, then their vectors. */
export async function indexKnowledge(db: Db, sources: Map<string, KnowledgeSource>, signal: AbortSignal) {
  await prepareSources(db, sources);
  let read = await processQueue(db, sources, signal);
  await syncVectors(db, signal, async () => {
    // Let text changes through during a rebuild, without starving the next vector batch.
    read += await processQueue(db, sources, signal, 1);
  });
  if (read > 0) logger.info({ documents: read }, "knowledge index updated");
  return { read };
}
