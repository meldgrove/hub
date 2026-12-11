import { eq, sql, type SQL } from "drizzle-orm";
import pg from "pg";
import type { Db, DbOrTx, Tx } from "../../db/client";
import { knowledgeDocuments } from "../../db/schema";
import { isFailedQuery } from "../../logger";
import { SemanticError } from "./errors";

/*
 * The vectors of the shared index, in PostgreSQL with pgvector: one row per
 * passage of a document, next to the documents themselves. The worker
 * creates the table, not a migration: its vector size is the model's, and
 * pgvector is needed only with search by meaning. A removed document takes
 * its passages along (foreign key), and a document's passages change in
 * the transaction that marks it done.
 */

export const TABLE = "knowledge_passages";
/** The setting that names the model whose vectors the table holds: `{ table, model, size }`. */
export const SETTING = "semantic";

/** Whether the table holds the vectors of `model`, as the worker made it. */
export function madeFor(stored: Record<string, unknown> | undefined, model: string): boolean {
  return stored?.table === TABLE && stored.model === model;
}

/** Most dimensions an HNSW index of `halfvec` takes. */
const MAX_DIMENSIONS = 4_000;
/** Passages read per document a search asks for: a long document has many near ones. */
const PASSAGES_PER_DOCUMENT = 10;
/** Most passages one search reads (pgvector's largest `hnsw.ef_search`). */
const MAX_PASSAGES = 1_000;

/** PostgreSQL's error code of a failed query; null for any other error. */
function databaseCode(error: unknown): string | null {
  const cause: unknown = isFailedQuery(error) ? error.cause : error;
  return cause instanceof pg.DatabaseError ? (cause.code ?? "unknown") : null;
}

/** A vector as pgvector reads it: `[0.1,0.2,…]`. */
export function vectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

/** Adds pgvector (the `vector` extension) to the database, unless it has it. */
export async function ensureExtension(db: DbOrTx) {
  const { rows } = await db.execute(sql`select 1 from pg_extension where extname = 'vector'`);
  if (rows.length > 0) return;
  try {
    await db.execute(sql`create extension if not exists vector`);
  } catch (error) {
    const code = databaseCode(error);
    if (code === null) throw error;
    throw new SemanticError(
      code === "42501"
        ? "The database user may not add pgvector: an administrator runs `create extension vector` once"
        : `PostgreSQL has no pgvector, the extension \`vector\` (${code})`,
    );
  }
}

export async function tableExists(db: DbOrTx): Promise<boolean> {
  const { rows } = await db.execute<{ exists: boolean }>(
    sql`select to_regclass(${TABLE}) is not null as exists`,
  );
  return rows[0]?.exists === true;
}

/** A new, empty table for vectors of `size` dimensions, with its index (cosine distance). */
export async function createTable(tx: Tx, size: number) {
  if (!Number.isInteger(size) || size < 1 || size > MAX_DIMENSIONS) {
    throw new SemanticError(
      `The model's vectors have ${size} dimensions; search by meaning takes 1 to 4,000`,
    );
  }
  await tx.execute(sql`drop table if exists ${sql.identifier(TABLE)}`);
  await tx.execute(sql`
    create table ${sql.identifier(TABLE)} (
      document_id uuid not null references knowledge_documents (id) on delete cascade,
      passage integer not null,
      embedding halfvec(${sql.raw(String(size))}) not null,
      primary key (document_id, passage)
    )`);
  await tx.execute(
    sql`create index knowledge_passages_embedding_idx on ${sql.identifier(TABLE)} using hnsw (embedding halfvec_cosine_ops)`,
  );
}

/**
 * Replaces a document's passages and marks it done, in one transaction;
 * nothing when it changed or left the index since `seen` (it stays due, or
 * is gone). True when written.
 */
export async function writePassages(
  db: Db,
  document: { id: string; seen: string },
  vectors: number[][],
  hash: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute(
      sql`select 1 from knowledge_documents where id = ${document.id} and updated_at = ${document.seen}::timestamptz for update`,
    );
    if (rows.length === 0) return false;
    await tx.execute(sql`delete from ${sql.identifier(TABLE)} where document_id = ${document.id}`);
    if (vectors.length > 0) {
      const values = vectors.map(
        (vector, passage) => sql`(${document.id}, ${passage}, ${vectorLiteral(vector)}::halfvec)`,
      );
      await tx.execute(
        sql`insert into ${sql.identifier(TABLE)} (document_id, passage, embedding) values ${sql.join(values, sql`, `)}`,
      );
    }
    await tx
      .update(knowledgeDocuments)
      .set({ vectorsUpdatedAt: sql`${knowledgeDocuments.updatedAt}`, vectorsHash: hash })
      .where(eq(knowledgeDocuments.id, document.id));
    return true;
  });
}

/**
 * The documents nearest to `vector`, each once by its nearest passage,
 * best first, among those that match `where` (a condition on
 * `knowledge_documents`, the same one search by words uses). Within
 * `timeoutMs`. The caller keeps only documents whose vectors are of their
 * text as it is now: that check stays out of this query, because
 * PostgreSQL misjudges how many documents pass it (two columns compared)
 * and would then compare every passage instead of using the index.
 */
export async function nearestDocuments(
  db: DbOrTx,
  query: { vector: number[]; where: SQL | undefined; limit: number; minScore: number },
  timeoutMs: number,
): Promise<{ documentId: string; passage: number; score: number }[]> {
  const passages = Math.min(MAX_PASSAGES, query.limit * PASSAGES_PER_DOCUMENT);
  const distance = sql`p.embedding <=> ${vectorLiteral(query.vector)}::halfvec`;
  const where = query.where ? sql`where ${query.where}` : sql``;
  const close = query.minScore > 0 ? sql`where distance <= ${1 - query.minScore}` : sql``;
  try {
    const rows = await db.transaction(async (tx) => {
      // Iterative scans: with a filter, the index goes on until enough passages pass it.
      await tx.execute(
        sql`select set_config('statement_timeout', ${String(Math.max(1, Math.round(timeoutMs)))}, true),
          set_config('hnsw.ef_search', ${String(Math.max(40, passages))}, true),
          set_config('hnsw.iterative_scan', 'relaxed_order', true)`,
      );
      const result = await tx.execute<{ document_id: string; passage: number; distance: number }>(sql`
        select document_id, passage, distance from (
          select distinct on (document_id) document_id, passage, distance from (
            select p.document_id, p.passage, ${distance} as distance
            from ${sql.identifier(TABLE)} p
            join knowledge_documents on knowledge_documents.id = p.document_id
            ${where}
            order by ${distance}
            limit ${passages}
          ) nearest
          order by document_id, distance
        ) best
        ${close}
        order by distance, document_id
        limit ${query.limit}`);
      return result.rows;
    });
    return rows.map((row) => ({
      documentId: row.document_id,
      passage: row.passage,
      score: 1 - Number(row.distance),
    }));
  } catch (error) {
    // In the Hub's words, with PostgreSQL's code only: its message can quote values.
    const code = databaseCode(error);
    if (code === null) throw error;
    throw new SemanticError(`PostgreSQL could not search by meaning (${code})`);
  }
}
