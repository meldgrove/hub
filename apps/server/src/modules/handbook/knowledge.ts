import { and, eq, inArray, isNull, like, or } from "drizzle-orm";
import { splitFrontmatter } from "@hub/shared/handbook/page";
import { ancestorPaths, pageUrl } from "@hub/shared/handbook/paths";
import type { DbOrTx } from "../../db/client";
import type { Readers } from "../../knowledge/readers";
import { noteChanged, type KnowledgeSource } from "../../knowledge/source";
import { sectionsOf } from "./pages/analyze";
import { pages, spaceMembers, spaces, spaceTeams } from "./schema";

const SOURCE = "handbook";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** How a change affects who reads the pages (`noteChanged`): true when it may take readers away. */
type Access = { narrowsAccess?: boolean };

/** Queues a page for the shared index. Call it in the transaction of the change. */
export async function notePage(db: DbOrTx, pageId: string, access: Access = {}) {
  await noteChanged(db, SOURCE, pageId, access);
}

/** Queues a page and every page below it (live or in the trash). */
export async function noteSubtree(db: DbOrTx, spaceId: string, path: string, access: Access = {}) {
  const rows = await db
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(eq(pages.spaceId, spaceId), or(eq(pages.path, path), like(pages.path, `${escapeLike(path)}/%`))),
    );
  for (const row of rows) await notePage(db, row.id, access);
}

/** Queues every page of a space: its name, access, members, name for bots or state changed. */
export async function noteSpace(db: DbOrTx, spaceId: string, access: Access = {}) {
  const rows = await db.select({ id: pages.id }).from(pages).where(eq(pages.spaceId, spaceId));
  for (const row of rows) await notePage(db, row.id, access);
}

/** Who reads a page: its space's readers, or only the space's editors for drafts and the pages below them. */
async function readersOf(
  db: DbOrTx,
  space: { id: string; access: string },
  page: { status: string; path: string },
): Promise<Readers> {
  const members = await db
    .select({ userId: spaceMembers.userId })
    .from(spaceMembers)
    .where(eq(spaceMembers.spaceId, space.id));
  const people = members.map((row) => row.userId);
  const above = ancestorPaths(page.path);
  const [draft] =
    above.length > 0
      ? await db
          .select({ id: pages.id })
          .from(pages)
          .where(
            and(
              eq(pages.spaceId, space.id),
              inArray(pages.path, above),
              eq(pages.status, "draft"),
              isNull(pages.deletedAt),
            ),
          )
          .limit(1)
      : [];
  // Owners and editors see drafts (`spaceAbilities`).
  if (page.status === "draft" || draft) return { teams: [], people };
  if (space.access === "everyone") return "everyone";
  const teamRows = await db
    .select({ teamId: spaceTeams.teamId })
    .from(spaceTeams)
    .where(eq(spaceTeams.spaceId, space.id));
  return { teams: teamRows.map((row) => row.teamId), people };
}

/**
 * The Handbook's live pages in the shared index, with their space's
 * readers and its name for bots (the collection). The key is the page's
 * ID; the page core (`pages/core.ts`) and the changes of a space queue the
 * pages they change.
 */
export const handbookKnowledge: KnowledgeSource = {
  version: 1,

  async document(db: DbOrTx, key: string) {
    if (!UUID.test(key)) return null;
    const [row] = await db
      .select({
        page: {
          id: pages.id,
          path: pages.path,
          title: pages.title,
          description: pages.description,
          status: pages.status,
          type: pages.type,
          tags: pages.tags,
          searchTerms: pages.searchTerms,
          markdown: pages.markdown,
          updatedAt: pages.updatedAt,
          deletedAt: pages.deletedAt,
        },
        space: {
          id: spaces.id,
          slug: spaces.slug,
          name: spaces.name,
          access: spaces.access,
          collection: spaces.collection,
        },
      })
      .from(pages)
      .innerJoin(spaces, eq(spaces.id, pages.spaceId))
      .where(eq(pages.id, key));
    if (!row || row.page.deletedAt) return null;
    const { page, space } = row;
    const text = sectionsOf(splitFrontmatter(page.markdown)?.body ?? page.markdown)
      .map((section) => [section.headingPath.join(" › "), section.content].filter(Boolean).join("\n"))
      .join("\n\n");
    return {
      type: page.type ?? "page",
      ref: null,
      title: page.title,
      path: pageUrl(space.slug, page.path),
      collection: space.collection,
      summary: (page.description ?? text).slice(0, 280),
      body: [page.searchTerms.join(", "), text].filter(Boolean).join("\n\n"),
      status: page.status,
      date: page.updatedAt,
      metadata: { space: space.name, ...(page.tags.length > 0 ? { tags: page.tags } : {}) },
      readers: await readersOf(db, space, page),
    };
  },

  async keys(db: DbOrTx) {
    const rows = await db.select({ id: pages.id }).from(pages).where(isNull(pages.deletedAt));
    return rows.map((row) => row.id);
  },
};
