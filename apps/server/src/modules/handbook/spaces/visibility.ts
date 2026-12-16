import { and, eq, inArray, isNotNull, isNull, ne, or, sql, type Column, type SQL } from "drizzle-orm";
import { ancestorPaths } from "@hub/shared/handbook/paths";
import type { DbOrTx } from "../../../db/client";
import { changeSets, pages, spaceMembers, spaces } from "../schema";
import type { Principal } from "../principal";
import { notFound } from "../../../http/errors";
import { abilitiesOf, readableSpace, roleFrom, type SpaceContext } from "./access";

/**
 * What a principal may see of pages and change sets. Only the spaces they
 * may read count (`readableSpace`). Drafts, the pages below them, the
 * trash, and change sets that change a draft or a page below one (live or
 * in the trash), put a page below a draft or propose a draft are only for
 * those whose abilities in the space include `seeDrafts` (`spaceAbilities`,
 * the only source of that rule); every other live page is for everyone who
 * reads the space. A draft thus hides its whole subtree until it is
 * published. Lists, counts and reads of pages and change sets filter
 * through here.
 */
export type Visibility = {
  /** The viewer may read this space. */
  readsSpace(spaceId: string): boolean;
  /** SQL condition: the page is live (not in the trash) and the viewer may see it. */
  livePages(columns?: PageColumns): SQL;
  /** SQL condition: the page is in the trash and the viewer sees the trash of its space. */
  trashedPages(columns?: PageColumns): SQL;
  /**
   * SQL condition on `change_sets`: it changes no draft and no page below a
   * live draft (live or in the trash), puts no page below a live draft and,
   * until it is merged, proposes no draft; merged, it left no page at a
   * version that readers could never read. Unless the viewer sees the drafts
   * of the space.
   */
  changeSets(): SQL;
  /**
   * SQL condition on `page_revisions` of a page the viewer may see: readers
   * could read this version once, or it is the newest one, unless the viewer
   * sees the drafts of the space.
   */
  revisions(): SQL;
  /** The viewer may see this page (live or in the trash): its status and its ancestors decide. */
  canSeePage(db: DbOrTx, page: PageRef): Promise<boolean>;
  /** 404 for a page the viewer may not see. */
  assertPage(db: DbOrTx, page: PageRef): Promise<void>;
  /** The viewer would see a page at this path: no live draft it may not see is above it. */
  canSeePath(db: DbOrTx, spaceId: string, path: string): Promise<boolean>;
  /** The viewer may see the change set (`changeSets` for one). */
  canSeeChangeSet(db: DbOrTx, changeSet: { id: string; spaceId: string }): Promise<boolean>;
  /** The viewer sees the drafts of this space (and the pages below them). */
  seesDrafts(spaceId: string): boolean;
  /** The viewer sees the trash of this space (the same ability as drafts). */
  seesTrash(spaceId: string): boolean;
};

type PageRef = { spaceId: string; status: string; path: string };

/**
 * The columns `livePages` and `trashedPages` read; `pages` by default. Raw
 * SQL that names the table by an alias passes its own (`sql\`p.status\``).
 */
export type PageColumns = {
  spaceId: Column | SQL;
  status: Column | SQL;
  deletedAt: Column | SQL;
  path: Column | SQL;
};

// Written with the table name: these columns also appear inside the
// subquery of `draftAbove`, where a bare "path" would mean its own pages
// (and Drizzle leaves column names unqualified in select lists).
const PAGES: PageColumns = {
  spaceId: sql`"handbook_pages"."space_id"`,
  status: sql`"handbook_pages"."status"`,
  deletedAt: sql`"handbook_pages"."deleted_at"`,
  path: sql`"handbook_pages"."path"`,
};

const idList = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

/**
 * SQL: a live draft of the space lies above the path (a page there is below
 * it), not counting drafts of the spaces in `except`. Live pages always have
 * live parents (pages/core.ts), so the drafts above a live page are its
 * draft ancestors.
 */
function draftAbove(spaceId: Column | SQL, path: Column | SQL, except: string[] = []): SQL {
  const seen = except.length > 0 ? sql` and draft_above.space_id not in (${idList(except)})` : sql``;
  return sql`exists (select 1 from handbook_pages draft_above where draft_above.space_id = ${spaceId}
    and draft_above.status = 'draft' and draft_above.deleted_at is null
    and starts_with(${path}, draft_above.path || '/')${seen})`;
}

/**
 * Call before every write to the space's pages: records that readers could
 * read the newest version of each page they see now, so it stays visible to
 * them as an old one. Only the first write
 * of a transaction counts. After it, the pages are in a state nobody has read:
 * a merge may publish a draft first and then take text out of a page below it.
 */
export async function notePublished(tx: DbOrTx, spaceId: string): Promise<void> {
  // Every write saves a revision, dated with the start of its transaction. A
  // row another transaction holds is being recorded by that one.
  await tx.execute(sql`update handbook_page_revisions set published = true where id in (
    select r.id from handbook_page_revisions r join handbook_pages p on p.id = r.page_id
    where p.space_id = ${spaceId} and not r.published and r.number = p.revision
      and p.deleted_at is null and p.status <> 'draft' and not ${draftAbove(sql`p.space_id`, sql`p.path`)}
      and not exists (select 1 from handbook_page_revisions own join handbook_pages o on o.id = own.page_id
        where own.created_at = now() and o.space_id = ${spaceId})
    for update of r skip locked)`);
}

/**
 * An event of a change set about this page is only for those who see the
 * space's drafts: the page is a draft or below one, the change set proposes
 * it as a draft, or an earlier event about it was hidden. The last keeps
 * the history hidden after the change is taken out of the change set.
 */
export async function hidesFromReaders(
  db: DbOrTx,
  changeSet: { id: string; spaceId: string },
  page: { id: string; path: string },
): Promise<boolean> {
  const result = await db.execute<{ hidden: boolean }>(sql`select (
    exists (select 1 from handbook_pages p where p.id = ${page.id}
      and (p.status = 'draft' or ${draftAbove(sql`p.space_id`, sql`p.path`)}))
    or ${draftAbove(sql`${changeSet.spaceId}::uuid`, sql`${page.path}`)}
    or exists (select 1 from handbook_change_set_items i
      where i.change_set_id = ${changeSet.id} and i.page_id = ${page.id} and i.draft)
    or exists (select 1 from handbook_change_set_events e
      where e.change_set_id = ${changeSet.id} and e.page_id = ${page.id} and e.hidden)
  ) as hidden`);
  return result.rows[0]?.hidden === true;
}

/**
 * `readable`: the spaces the viewer may read; `draftSpaces`: those of them
 * whose drafts the viewer sees.
 */
function visibility(readable: ReadonlySet<string>, draftSpaces: ReadonlySet<string>): Visibility {
  const readableIds = [...readable];
  const ids = [...draftSpaces].filter((id) => readable.has(id));
  const readsSpace = (spaceId: string) => readable.has(spaceId);
  const seesDrafts = (spaceId: string) => readable.has(spaceId) && draftSpaces.has(spaceId);
  const inReadable = (spaceId: Column | SQL) =>
    readableIds.length > 0 ? inArray(sql`${spaceId}`, readableIds) : sql`false`;
  const canSeePath = async (db: DbOrTx, spaceId: string, path: string) => {
    if (!readsSpace(spaceId)) return false;
    if (seesDrafts(spaceId)) return true;
    const above = ancestorPaths(path);
    if (above.length === 0) return true;
    const [draft] = await db
      .select({ id: pages.id })
      .from(pages)
      .where(
        and(
          eq(pages.spaceId, spaceId),
          inArray(pages.path, above),
          eq(pages.status, "draft"),
          isNull(pages.deletedAt),
        ),
      )
      .limit(1);
    return !draft;
  };
  const canSeePage = async (db: DbOrTx, page: PageRef) =>
    (page.status !== "draft" || seesDrafts(page.spaceId)) && (await canSeePath(db, page.spaceId, page.path));
  const changeSetCondition = () => {
    // "handbook_change_sets" written out: inside the subquery an unqualified id would mean i.id or p.id.
    const space = sql`"handbook_change_sets"."space_id"`;
    // The page an item changes (none for new pages), and the path it puts a page at.
    // A file that would make its page a draft (i.draft) is as private as a draft, for
    // as long as it is a proposal: after the merge the last version it saved of each
    // page decides (a merge can save a page and then move it out from below a draft).
    const hidesNothing = sql`not exists (select 1 from handbook_change_set_items i left join handbook_pages p on p.id = i.page_id
      where i.change_set_id = "handbook_change_sets"."id"
        and (p.status = 'draft' or ${draftAbove(sql`p.space_id`, sql`p.path`)} or ${draftAbove(space, sql`i.path`)}
          or (i.draft and "handbook_change_sets"."status" <> 'merged')))
      and not exists (select 1 from handbook_page_revisions r join handbook_pages p on p.id = r.page_id
        where r.change_set_id = "handbook_change_sets"."id" and not r.published and r.number <> p.revision
          and not exists (select 1 from handbook_page_revisions later where later.page_id = r.page_id
            and later.change_set_id = r.change_set_id and later.number > r.number))`;
    const seen = ids.length === 0 ? hidesNothing : sql`(${hidesNothing} or ${space} in (${idList(ids)}))`;
    return and(inReadable(space), seen)!;
  };
  return {
    readsSpace,
    livePages(columns = PAGES) {
      const notDraft = ne(sql`${columns.status}`, "draft");
      return and(
        isNull(columns.deletedAt),
        inReadable(columns.spaceId),
        ids.length > 0 ? or(notDraft, inArray(sql`${columns.spaceId}`, ids)) : notDraft,
        // A top-level "not exists": PostgreSQL makes it an anti-join.
        sql`not ${draftAbove(columns.spaceId, columns.path, ids)}`,
      )!;
    },
    trashedPages(columns = PAGES) {
      return ids.length > 0
        ? and(isNotNull(columns.deletedAt), inArray(sql`${columns.spaceId}`, ids))!
        : sql`false`;
    },
    changeSets: changeSetCondition,
    revisions() {
      // Written with the table name, see PAGES.
      const seen = ids.length > 0 ? sql`p.space_id in (${idList(ids)}) or ` : sql``;
      return sql`("handbook_page_revisions"."published" or exists (select 1 from handbook_pages p
        where p.id = "handbook_page_revisions"."page_id"
          and (${seen}p.revision = "handbook_page_revisions"."number")))`;
    },
    canSeePage,
    async assertPage(db, page) {
      if (!(await canSeePage(db, page))) throw notFound("No such page");
    },
    canSeePath,
    async canSeeChangeSet(db, changeSet) {
      if (!readsSpace(changeSet.spaceId)) return false;
      if (seesDrafts(changeSet.spaceId)) return true;
      const [row] = await db
        .select({ id: changeSets.id })
        .from(changeSets)
        .where(and(eq(changeSets.id, changeSet.id), changeSetCondition()));
      return Boolean(row);
    },
    seesDrafts,
    seesTrash: seesDrafts,
  };
}

/**
 * What the principal may see in every space, loaded once per request: the
 * spaces they may read, and their memberships, asking `abilitiesOf` about
 * each.
 */
export async function visibilityOf(db: DbOrTx, principal: Principal): Promise<Visibility> {
  const [readable, rows] = await Promise.all([
    db.select({ id: spaces.id }).from(spaces).where(readableSpace(principal.id)),
    db
      .select({
        id: spaces.id,
        archivedAt: spaces.archivedAt,
        source: spaces.source,
        role: spaceMembers.role,
      })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .where(eq(spaceMembers.userId, principal.id)),
  ]);
  const seen = rows.filter((row) => abilitiesOf(principal, roleFrom(row.role), row).seeDrafts);
  return visibility(new Set(readable.map((row) => row.id)), new Set(seen.map((row) => row.id)));
}

/**
 * What the principal may see in one space, from its context (no query): a
 * context exists only for a space they may read. Outside that space it
 * shows nothing.
 */
export function spaceVisibility(context: SpaceContext): Visibility {
  return visibility(
    new Set([context.space.id]),
    new Set(context.abilities.seeDrafts ? [context.space.id] : []),
  );
}
