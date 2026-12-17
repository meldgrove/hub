import { createHash } from "node:crypto";
import { asc, sql } from "drizzle-orm";
import { config, type SemanticConfig } from "../../config";
import { getSetting, putSetting } from "../../core/settings";
import type { Db } from "../../db/client";
import { knowledgeDocuments } from "../../db/schema";
import { logger } from "../../logger";
import { embed } from "./embeddings";
import { recovered, reportFailure, SemanticError } from "./errors";
import { PASSAGES_VERSION, embeddingText, passagesOf } from "./passages";
import { createTable, ensureExtension, madeFor, SETTING, TABLE, tableExists, writePassages } from "./vectors";

/*
 * Keeps the vectors in step with the index (docs/architecture.md, Search).
 * A document is due while its `vectors_updated_at` differs from its
 * `updated_at`; its passages change in the transaction that marks it done,
 * so a run cut short by a restart just leaves the rest due. A removed
 * document takes its passages along (`vectors.ts`).
 */

/** Documents embedded per round. */
const ROUND = 16;
/** A run stops after this long; the next one goes on. */
const RUN_MS = 10 * 60_000;

type Due = {
  id: string;
  source: string;
  ref: string | null;
  title: string;
  summary: string;
  body: string;
  vectorsHash: string | null;
  /** `updated_at` as PostgreSQL writes it (microseconds), to compare exactly. */
  seen: string;
};

/**
 * The table is trusted only when the settings say the worker made it for
 * this model and it still exists; otherwise it starts over: a new table,
 * every document due again, in one transaction.
 */
async function prepareTable(db: Db, semantic: SemanticConfig, signal: AbortSignal) {
  if (madeFor(await getSetting(db, SETTING), semantic.model) && (await tableExists(db))) return;
  await ensureExtension(db);
  const [probe] = await embed(semantic, ["Hub"], signal);
  const size = probe!.length;
  await db.transaction(async (tx) => {
    await tx.update(knowledgeDocuments).set({ vectorsUpdatedAt: null, vectorsHash: null });
    await createTable(tx, size);
    await putSetting(tx, SETTING, { table: TABLE, model: semantic.model, size });
  });
  logger.info({ size }, "semantic index created");
}

function hashOf(semantic: SemanticConfig, document: Due, texts: string[]): string {
  return createHash("sha256")
    .update(JSON.stringify([semantic.model, PASSAGES_VERSION, document.source, texts]))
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
async function embedDue(
  db: Db,
  semantic: SemanticConfig,
  signal: AbortSignal,
  betweenRounds: () => Promise<void>,
) {
  const started = Date.now();
  let embedded = 0;
  let unchanged = 0;
  for (let round = 0; !signal.aborted && Date.now() - started < RUN_MS; round++) {
    if (round > 0) await betweenRounds();
    if (signal.aborted || Date.now() - started >= RUN_MS) break;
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
    const vectors = await embed(
      semantic,
      work.flatMap((entry) => entry.texts),
      signal,
    );
    let next = 0;
    for (const { document, texts, hash } of work) {
      const own = vectors.slice(next, next + texts.length);
      next += texts.length;
      // Changed or removed meanwhile: it stays due, or is gone.
      if (await writePassages(db, document, own, hash)) embedded += 1;
    }
  }
  return { embedded, unchanged };
}

/**
 * Part of the index job: embeds the documents that are new or changed. A
 * failing embedding service, or a database without pgvector, is logged,
 * and the next run goes on where this one stopped. While search by meaning
 * is off, nothing happens: the table keeps its vectors for when it is on
 * again, and removed documents still take theirs along.
 */
export async function syncVectors(db: Db, signal: AbortSignal, betweenRounds: () => Promise<void>) {
  const semantic = config().semantic;
  if (!semantic) return;
  try {
    await prepareTable(db, semantic, signal);
    const { embedded, unchanged } = await embedDue(db, semantic, signal, betweenRounds);
    if (embedded > 0) logger.info({ embedded, unchanged }, "semantic index updated");
    recovered("semantic-sync");
  } catch (error) {
    if (!(error instanceof SemanticError)) throw error;
    reportFailure("semantic-sync", error);
  }
}
