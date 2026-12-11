import { eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import type { KnowledgeSource } from "../../knowledge/source";
import { itkbPages } from "./schema";

/**
 * The IT knowledge base in the shared index: the pages every member may
 * read (only those are stored, `pages.ts`), each linking to its page on the
 * site. The key is the site's page ID.
 */
export const itkbKnowledge: KnowledgeSource = {
  version: 1,

  async document(db: DbOrTx, key: string) {
    const [page] = await db.select().from(itkbPages).where(eq(itkbPages.id, key));
    if (!page) return null;
    return {
      type: "page",
      ref: null,
      title: page.title,
      path: page.url,
      summary: page.summary,
      // The search terms count like the text, as on the site.
      body:
        page.searchTerms.length > 0
          ? `${page.body}\n\nSearch terms: ${page.searchTerms.join(", ")}`
          : page.body,
      status: page.status,
      date: page.lastUpdated,
      metadata: {
        section: page.section,
        pageType: page.pageType,
        escalation: page.escalation,
      },
      // Only pages every member may read are stored (`pages.ts`).
      readers: "everyone",
    };
  },

  async keys(db: DbOrTx) {
    const rows = await db.select({ id: itkbPages.id }).from(itkbPages);
    return rows.map((row) => row.id);
  },
};
