import { and, desc, eq, getTableColumns, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import { MODULES } from "@hub/shared/api/modules";
import {
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  isExternalPath,
  MAX_SNIPPET,
  type KnowledgeDocument,
  type MemberHit,
  type MemberResults,
  type MemberSearch,
  type SearchHit,
  type SearchOptions,
  type SearchResults,
} from "@hub/shared/api/search";
import { config } from "../config";
import { activeModules } from "../core/modules";
import { iso } from "../core/iso";
import type { DbOrTx } from "../db/client";
import { knowledgeDocuments, teams } from "../db/schema";
import { readableBy, type Viewer } from "./readers";
import { passagesOf } from "./semantic/passages";
import { fuse, semanticMatches } from "./semantic/search";

/*
 * Search of the shared index, by words (PostgreSQL full-text search in
 * English and German, and word for word) and, with pgvector, by meaning,
 * fused into one list. Every search and read is for a `Viewer`: it finds
 * only the documents it may read (`readers.ts`). Documents of modules that
 * are off are left out.
 */

/**
 * What a search reads: the sources it leaves out (`hidden`: modules that
 * are off), when set the only sources or collections it reads, and the keys
 * its viewer holds (`readers.ts`).
 */
type Scope = { hidden: string[]; only: string[] | null; readers: readonly string[]; filters?: SQL };

/** The text search configurations: the first one also marks the matching words. */
const LANGUAGES = ["english", "german", "simple"] as const;
/** Most words of a query that count one by one, after the common ones went. */
const MAX_WORDS = 12;

/** The columns a search reads: not the search data, which is larger than the text it is made from. */
const { searchVector: _searchVector, ...rowColumns } = getTableColumns(knowledgeDocuments);
type Row = Omit<typeof knowledgeDocuments.$inferSelect, "searchVector">;

/** The sources of modules that are off. */
export async function hiddenSources(db: DbOrTx): Promise<string[]> {
  const active = await activeModules(db);
  return MODULES.filter((id) => !active.has(id));
}

const textArray = (values: readonly string[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;

/**
 * The documents of a search: readable by its viewer, of active modules, and
 * with `only`, of these sources or collections (a module that is off hides
 * its documents in a collection too).
 */
const visible = ({ hidden, only, readers, filters }: Scope): SQL =>
  and(
    readableBy({ keys: readers }, knowledgeDocuments.readers),
    filters,
    hidden.length > 0 ? notInArray(knowledgeDocuments.source, hidden) : undefined,
    only
      ? or(inArray(knowledgeDocuments.source, only), inArray(knowledgeDocuments.collection, only))
      : undefined,
  )!;

const owner = sql<string>`${knowledgeDocuments.metadata} #>> '{_search,teamId}'`;

/** Choices come only from readable documents, independent of the current query or limit. */
export async function searchOptions(db: DbOrTx, viewer: Viewer): Promise<SearchOptions> {
  const scope = { hidden: await hiddenSources(db), only: null, readers: viewer.keys };
  const rows = await db
    .selectDistinct({
      source: knowledgeDocuments.source,
      type: knowledgeDocuments.type,
      team: { id: teams.id, name: teams.name },
    })
    .from(knowledgeDocuments)
    .leftJoin(teams, sql`${teams.id}::text = ${owner}`)
    .where(visible(scope))
    .orderBy(teams.name, teams.id);
  const owners = new Map<string, { id: string; name: string }>();
  for (const { team } of rows) if (team) owners.set(team.id, team);
  return {
    sources: [...new Set(rows.map((row) => row.source))].sort(),
    types: [...new Set(rows.map((row) => row.type))].sort(),
    teams: [...owners.values()],
  };
}

function tsQuery(text: string): SQL {
  return sql.join(
    LANGUAGES.map((language) => sql`websearch_to_tsquery(${language}::regconfig, ${text})`),
    sql` || `,
  );
}

/** A text in every search configuration, unweighted. */
function textVector(text: SQL): SQL {
  return sql.join(
    LANGUAGES.map((language) => sql`to_tsvector(${language}::regconfig, ${text})`),
    sql` || `,
  );
}

/** The words of a query (at most 50), without the signs around them; a word with a minus before it does not count. */
export function wordsOf(query: string): string[] {
  const words: string[] = [];
  for (const part of query.split(/\s+/)) {
    if (part.startsWith("-")) continue;
    const word = part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").slice(0, 100);
    if (word && !words.some((other) => other.toLowerCase() === word.toLowerCase())) words.push(word);
  }
  return words.slice(0, 50);
}

/**
 * A quoted phrase or a word left out (`-wifi`) asks for exactly that: no
 * words one by one, and nothing merely near in meaning.
 */
async function asksForExactly(db: DbOrTx, query: string): Promise<boolean> {
  if (query.includes('"')) return true;
  if (!query.includes("-")) return false;
  // Left out as PostgreSQL reads it (`travel (-wifi)`, `travel - wifi`): a `!` outside the quoted words.
  const parsed = await db.execute<{ query: string }>(
    sql`select websearch_to_tsquery('simple', ${query})::text as query`,
  );
  return parsed.rows[0]?.query.replace(/'(?:[^']|'')*'/g, "").includes("!") ?? false;
}

/**
 * The words that narrow a search: those no search language counts as too
 * common ("wie", "the"). The `simple` configuration keeps every word, so
 * without this a question's small words would match almost every document.
 * None for a query with a quoted phrase or a word left out.
 */
async function searchWords(db: DbOrTx, query: string): Promise<string[]> {
  if (await asksForExactly(db, query)) return [];
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const { rows } = await db.execute<{ word: string }>(sql`
    select word from unnest(${textArray(words)}) with ordinality as w(word, n)
    where numnode(plainto_tsquery('english', word)) > 0 and numnode(plainto_tsquery('german', word)) > 0
    order by n`);
  return rows.map((row) => row.word).slice(0, MAX_WORDS);
}

/** One word in every search configuration. */
function wordQuery(word: string): SQL {
  return sql`(${sql.join(
    LANGUAGES.map((language) => sql`plainto_tsquery(${language}::regconfig, ${word})`),
    sql` || `,
  )})`;
}

export function snippetOf(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_SNIPPET ? `${flat.slice(0, MAX_SNIPPET - 1)}…` : flat;
}

/** A result before it becomes a hit: the document, the text to show, and whether it matched precisely. */
type Found = { row: Row; snippet: string | null; precise: boolean };

/*
 * Documents with some of the words count too, so that a question finds the
 * documents that answer it: an exact reference (`LB-12`) first, then
 * documents with every word (or the quoted phrase), then by how many of the
 * words they have, then `ts_rank`. Without `snippets`, they come without a text to show.
 */
async function byWords(
  db: DbOrTx,
  query: string,
  limit: number,
  scope: Scope,
  snippets = true,
): Promise<Found[]> {
  const all = sql`(${tsQuery(query)})`;
  const words = await searchWords(db, query);
  const any = words.length > 0 ? sql`(${sql.join(words.map(wordQuery), sql` || `)})` : all;
  const vector = knowledgeDocuments.searchVector;
  const matched =
    words.length > 0
      ? sql`(${sql.join(
          words.map((word) => sql`(${vector} @@ ${wordQuery(word)})::int`),
          sql` + `,
        )})`
      : sql`0`;
  const ref = query.trim().toUpperCase();
  // As in knowledge_documents_ref_idx; NULL for a document without a reference.
  const isRef = sql`upper(${knowledgeDocuments.ref}) = ${ref}`;
  const headline = `StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}, MaxWords=35, MinWords=12, ShortWord=2, MaxFragments=1, FragmentDelimiter=" … "`;
  const score = sql<number>`(case when ${isRef} then 100 else 0 end)
    + (case when ${vector} @@ ${all} then 1 else 0 end) + ${matched}
    + ts_rank(${vector}, ${any})`;
  // The summary, unless only the whole text has the words (an answer deep in a page).
  const inSummary = sql`(${textVector(sql`${knowledgeDocuments.title} || ' ' || ${knowledgeDocuments.summary}`)}) @@ ${any}`;
  // The body's words in the index (weight C): splitting every body into words again took most of a
  // search. Only single words: a phrase, which a query without `words` may hold, needs their places
  // in the body, which the index does not keep in full.
  const inBody =
    words.length === 0
      ? sql`(${textVector(sql`${knowledgeDocuments.body}`)}) @@ ${any}`
      : sql`ts_filter(${vector}, '{c}') @@ ${any}`;
  const text = sql`case when ${knowledgeDocuments.summary} = '' or (not ${inSummary} and ${inBody}) then ${knowledgeDocuments.body} else ${knowledgeDocuments.summary} end`;
  return db.transaction(async (tx) => {
    // PostgreSQL does not count what reading the search data of every document
    // costs, so it would often read the whole table instead of the index.
    await tx.execute(sql`set local random_page_cost = 1.1`);
    return tx
      .select({
        row: rowColumns,
        snippet: snippets
          ? sql<string | null>`ts_headline(${LANGUAGES[0]}::regconfig, ${text}, ${any}, ${headline})`
          : sql<string | null>`null`,
        precise: sql<boolean>`coalesce(${vector} @@ ${all} or ${isRef}, false)`,
      })
      .from(knowledgeDocuments)
      .where(and(sql`(${vector} @@ ${any} or ${vector} @@ ${all} or ${isRef})`, visible(scope)))
      .orderBy(desc(score), desc(knowledgeDocuments.date))
      .limit(limit);
  });
}

/*
 * The documents nearest in meaning, within the same scope as by words, and
 * only those whose vectors are of their text as it is now; the text shown
 * is the passage that matched.
 */
async function byMeaning(
  db: DbOrTx,
  query: string,
  limit: number,
  scope: Scope,
  signal: AbortSignal,
): Promise<Found[]> {
  const matches = await semanticMatches(db, query, limit * 2, visible(scope), signal);
  if (matches.length === 0) return [];
  const rows = await db
    .select(rowColumns)
    .from(knowledgeDocuments)
    .where(
      and(
        inArray(
          knowledgeDocuments.id,
          matches.map((match) => match.documentId),
        ),
        sql`${knowledgeDocuments.vectorsUpdatedAt} = ${knowledgeDocuments.updatedAt}`,
        visible(scope),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return matches
    .flatMap((match) => {
      const row = byId.get(match.documentId);
      if (!row) return [];
      const passage = passagesOf(row)[match.passage];
      return [{ row, snippet: passage ? passage.replace(/^#{1,6}\s+/gm, "") : null, precise: false }];
    })
    .slice(0, limit);
}

export const documentIdOf = (row: Pick<Row, "source" | "key">) => `${row.source}:${row.key}`;

/** Where people open a document: its page in the Hub, or its original outside the Hub. */
export const documentUrl = (path: string) => (isExternalPath(path) ? path : `${config().APP_URL}${path}`);

/** A snippet without the marks around the words that matched. */
export const withoutHighlights = (text: string) =>
  text.replaceAll(HIGHLIGHT_START, "").replaceAll(HIGHLIGHT_END, "");

/** A document's whole text: its summary, then its body. */
export const documentText = (document: Pick<KnowledgeDocument, "summary" | "body">) =>
  [document.summary, document.body].filter((part) => part.trim()).join("\n\n");

function hitOf(row: Row, snippet: string | null): SearchHit {
  return {
    id: documentIdOf(row),
    source: row.source,
    type: row.type,
    ref: row.ref,
    title: row.title,
    path: row.path,
    status: row.status,
    date: iso(row.date),
    snippet: snippetOf(snippet ?? (row.summary || row.body)),
  };
}

/**
 * A hit, for one found by meaning the whole passage that matched (its
 * snippet is cut short), and the collection its document belongs to.
 */
export type FoundHit = {
  hit: SearchHit;
  passage: string | null;
  collection: string | null;
};

type RankedHit = FoundHit & {
  match: MemberHit["match"];
  supersededBy: string | null;
};

/**
 * Search by words and, with EMBEDDINGS_URL, by meaning, fused into one list
 * (`fuse`): an exact reference (`LB-12`) and documents with every word
 * first. A document found by meaning shows its passage. Only what `viewer`
 * may read; with `only`, just the documents of these sources (module IDs)
 * or collections (`itkb`).
 */
export async function findKnowledge(
  db: DbOrTx,
  viewer: Viewer,
  query: string,
  limit: number,
  signal: AbortSignal,
  only: string[] | null = null,
): Promise<{ items: FoundHit[]; semantic: boolean }> {
  const found = await ranked(db, query, limit, signal, {
    hidden: await hiddenSources(db),
    only,
    readers: viewer.keys,
  });
  return {
    items: found.items.map(({ hit, passage, collection }) => ({ hit, passage, collection })),
    semantic: found.semantic,
  };
}

async function ranked(db: DbOrTx, query: string, limit: number, signal: AbortSignal, scope: Scope) {
  const semantic = config().semantic !== null && !(await asksForExactly(db, query));
  const [words, meaning] = await Promise.all([
    byWords(db, query, limit, scope),
    semantic ? byMeaning(db, query, limit, scope, signal) : Promise.resolve([]),
  ]);
  const passages = new Map(meaning.map((found) => [found.row.id, found.snippet]));
  const lexical = new Set(words.map((found) => found.row.id));
  const ref = query.trim().toUpperCase();
  function evidence(row: Row): MemberHit["match"] {
    if (row.ref?.toUpperCase() === ref) return "reference";
    if (!passages.has(row.id)) return "words";
    return lexical.has(row.id) ? "both" : "meaning";
  }
  const items = fuse(
    words,
    meaning,
    (found) => found.row.id,
    (found) => found.precise,
    limit,
  ).map(({ row, snippet }): RankedHit => {
    const passage = passages.get(row.id) ?? null;
    const supersededBy =
      row.source === "logbook" && row.type === "decision"
        ? (row.metadata._search?.supersededBy ?? null)
        : null;
    return {
      hit: hitOf(row, passage ?? snippet),
      passage,
      collection: row.collection,
      match: evidence(row),
      supersededBy,
    };
  });
  return { items, semantic };
}

/** References in a text, as documents have them (such as `LB-12`). */
const REFS = /\b[A-Z][A-Z0-9]{0,9}-\d{1,9}\b/g;

type MatchKind = {
  sources: string[];
  types: string[] | null;
  /** Require a direct reference or the meeting title as a phrase in the document title. */
  titleOnly?: boolean;
};

const phrase = (title: string) =>
  ` ${title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/**
 * The documents that clearly belong to a text with a title, such as a
 * meeting's title and description (meeting prep), best first: those whose
 * reference or path it names (`LB-12`), those with every word of the title when the
 * title has at least two words that narrow a search, and those found both
 * by words and by meaning for the whole text. Nothing merely near in
 * meaning or sharing a word or two. Up to `limit` of each kind (`types` of
 * `sources`), and only what `viewer` may read. One search for all kinds.
 */
export async function strongMatches<K extends string>(
  db: DbOrTx,
  viewer: Viewer,
  text: { title: string; body: string; paths?: string[] },
  kinds: Record<K, MatchKind>,
  limit: number,
  signal: AbortSignal,
): Promise<Record<K, SearchHit[]>> {
  const wanted = Object.entries(kinds) as [K, MatchKind][];
  const scope: Scope = {
    hidden: await hiddenSources(db),
    only: [...new Set(wanted.flatMap(([, kind]) => kind.sources))],
    readers: viewer.keys,
  };
  const whole = `${text.title}\n${text.body}`;
  const refs = [...new Set(whole.toUpperCase().match(REFS) ?? [])].slice(0, 20);
  const paths = text.paths ?? [];
  const [named, titled, words, meaning] = await Promise.all([
    refs.length || paths.length
      ? db
          .select(rowColumns)
          .from(knowledgeDocuments)
          .where(
            and(
              or(
                inArray(sql`upper(${knowledgeDocuments.ref})`, refs),
                inArray(knowledgeDocuments.path, paths),
              ),
              visible(scope),
            ),
          )
      : Promise.resolve([]),
    // Only the title's words, so that none of it reads as search syntax ("or", quotes).
    searchWords(db, text.title).then((titleWords) =>
      titleWords.length >= 2
        ? byWords(db, titleWords.join(" "), limit * 4 * wanted.length, scope, false)
        : [],
    ),
    config().semantic ? byWords(db, whole, 20, scope, false) : Promise.resolve([]),
    semanticMatches(db, whole, 20, visible(scope), signal),
  ]);
  const near = new Set(meaning.map((match) => match.documentId));
  const precise = titled.filter((found) => found.precise).map((found) => found.row);
  const related = words.filter((found) => near.has(found.row.id)).map((found) => found.row);
  const title = phrase(text.title);
  return Object.fromEntries(
    wanted.map(([key, kind]) => {
      const rows = kind.titleOnly
        ? [...named, ...precise.filter((row) => phrase(row.title).includes(title))]
        : [...named, ...precise, ...related];
      const unique = rows.filter((row, index) => rows.findIndex((other) => other.id === row.id) === index);
      return [
        key,
        unique
          .filter(
            (row) =>
              kind.sources.includes(row.source) && (kind.types === null || kind.types.includes(row.type)),
          )
          .slice(0, limit)
          .map((row) => hitOf(row, null)),
      ];
    }),
  ) as Record<K, SearchHit[]>;
}

/** Follow replacements outside the query filters, still checking access at each step. */
async function currentDecisions(db: DbOrTx, scope: Scope, keys: string[]) {
  const current = new Map<string, { ref: string; path: string }>();
  if (keys.length === 0) return current;
  const readable = and(
    visible(scope),
    eq(knowledgeDocuments.source, "logbook"),
    eq(knowledgeDocuments.type, "decision"),
  );
  // UNION (not UNION ALL) stops if a chain ever loops.
  const { rows } = await db.execute<{ first: string; ref: string; path: string }>(sql`
    with recursive replacements(first, next, ref, path) as (
      select key, metadata #>> '{_search,supersededBy}', ref, path
      from knowledge_documents
      where ${readable} and ${inArray(knowledgeDocuments.key, keys)}
      union
      select r.first, metadata #>> '{_search,supersededBy}', knowledge_documents.ref, knowledge_documents.path
      from knowledge_documents join replacements r on knowledge_documents.key = r.next
      where ${readable}
    )
    select first, ref, path from replacements where next is null and ref is not null`);
  for (const { first, ref, path } of rows) current.set(first, { ref, path });
  return current;
}

/** Full results for people. A source here is a module, never a bot's collection. */
export async function memberSearch(
  db: DbOrTx,
  viewer: Viewer,
  query: MemberSearch,
  signal: AbortSignal,
): Promise<MemberResults> {
  const scope = { hidden: await hiddenSources(db), only: null, readers: viewer.keys };
  const { source, type, team, from, to, timeZone = "UTC" } = query;
  const filters = and(
    source ? eq(knowledgeDocuments.source, source) : undefined,
    type ? eq(knowledgeDocuments.type, type) : undefined,
    team ? eq(owner, team) : undefined,
    // Calendar boundaries in the viewer's time zone, including the entire last day.
    from ? sql`${knowledgeDocuments.date} >= ${from}::date::timestamp at time zone ${timeZone}` : undefined,
    to ? sql`${knowledgeDocuments.date} < (${to}::date + 1)::timestamp at time zone ${timeZone}` : undefined,
  );
  const found = await ranked(db, query.q, query.limit, signal, { ...scope, filters });
  const current = await currentDecisions(
    db,
    scope,
    found.items.flatMap(({ supersededBy }) => (supersededBy ? [supersededBy] : [])),
  );
  return {
    items: found.items.map(({ hit, match, supersededBy }) => ({
      ...hit,
      match,
      ...(supersededBy ? { replaced: { current: current.get(supersededBy) ?? null } } : {}),
    })),
    semantic: found.semantic,
  };
}

/** `findKnowledge` as AI apps get it. */
export async function searchKnowledge(
  db: DbOrTx,
  viewer: Viewer,
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<SearchResults> {
  const found = await findKnowledge(db, viewer, query, limit, signal);
  return { items: found.items.map((item) => item.hit), semantic: found.semantic };
}

/**
 * Where the bodies of some documents (IDs `<source>:<key>`) have the words
 * of a query: up to three fragments each, marked like snippets. For excerpts
 * of long documents (`excerptFor`), whose snippet may come from the summary
 * while the answer is deep in the text. Documents without the words in
 * their body, or that `viewer` may not read, are missing.
 */
export async function bodyMatches(
  db: DbOrTx,
  viewer: Viewer,
  query: string,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const words = await searchWords(db, query);
  const any =
    words.length > 0 ? sql`(${sql.join(words.map(wordQuery), sql` || `)})` : sql`(${tsQuery(query)})`;
  const options = `StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}, MaxWords=35, MinWords=12, ShortWord=2, MaxFragments=3, FragmentDelimiter=" … "`;
  const id = sql<string>`${knowledgeDocuments.source} || ':' || ${knowledgeDocuments.key}`;
  const rows = await db
    .select({
      id,
      text: sql<string>`ts_headline(${LANGUAGES[0]}::regconfig, ${knowledgeDocuments.body}, ${any}, ${options})`,
    })
    .from(knowledgeDocuments)
    .where(
      and(
        inArray(id, ids),
        readableBy(viewer, knowledgeDocuments.readers),
        sql`(${textVector(sql`${knowledgeDocuments.body}`)}) @@ ${any}`,
      ),
    );
  return new Map(rows.map((row) => [row.id, row.text]));
}

/**
 * A document by its ID (`<source>:<key>`); null when the index has none,
 * its module is off, or `viewer` may not read it.
 */
export async function getDocument(db: DbOrTx, viewer: Viewer, id: string): Promise<KnowledgeDocument | null> {
  const colon = id.indexOf(":");
  if (colon < 1) return null;
  const [source, key] = [id.slice(0, colon), id.slice(colon + 1)];
  const hidden = await hiddenSources(db);
  if (hidden.includes(source)) return null;
  const [row] = await db
    .select()
    .from(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.source, source),
        eq(knowledgeDocuments.key, key),
        readableBy(viewer, knowledgeDocuments.readers),
      ),
    );
  if (!row) return null;
  return {
    id: documentIdOf(row),
    source: row.source,
    type: row.type,
    ref: row.ref,
    title: row.title,
    path: row.path,
    status: row.status,
    date: iso(row.date),
    summary: row.summary,
    body: row.body,
    metadata: Object.fromEntries(
      Object.entries(row.metadata).filter(
        (entry): entry is [string, string | number | boolean | null | string[]] =>
          entry[1] === null ||
          ["string", "number", "boolean"].includes(typeof entry[1]) ||
          (Array.isArray(entry[1]) && entry[1].every((value) => typeof value === "string")),
      ),
    ),
  };
}
