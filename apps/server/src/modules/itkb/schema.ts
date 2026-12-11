import { sql } from "drizzle-orm";
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

/*
 * The IT knowledge base (`docs/it-knowledge-base.md`): the pages its site
 * sent that every member may read. Each delivery replaces a page; pages the
 * site no longer lists, no longer for everyone or not meant for answers are
 * removed. The site stays the record.
 */

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const itkbPages = pgTable("itkb_pages", {
  /** The site's ID for the page, e.g. `tool.relution`. */
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  /** The page on the site. */
  url: text("url").notNull(),
  summary: text("summary").notNull().default(""),
  /** The page's text, its chunks in order. */
  body: text("body").notNull().default(""),
  /** `deprecated`, `draft guidance` or null. */
  status: text("status"),
  /** Its folder below `docs/` in the site's repository, e.g. `policies`. */
  section: text("section"),
  pageType: text("page_type"),
  searchTerms: text("search_terms")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** Whom to ask when the page does not answer, as the site says. */
  escalation: text("escalation"),
  /** When the page itself last changed, as the site says. */
  lastUpdated: timestamptz("last_updated"),
  receivedAt: timestamptz("received_at").notNull().defaultNow(),
});
