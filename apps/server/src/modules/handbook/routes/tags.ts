import { Hono } from "hono";
import { and, arrayContains, asc, eq, sql } from "drizzle-orm";
import { recentQuerySchema } from "@hub/shared/api/handbook/pages";
import { normalizeTag } from "@hub/shared/handbook/page";
import { getDb } from "../../../db/client";
import { pages, spaces } from "../schema";
import type { AppEnv } from "../../../http/env";
import { queryOf } from "../../../http/middleware";
import { principalOf } from "../principal";
import { spaceContext } from "../spaces/access";
import { visibilityOf } from "../spaces/visibility";
import { pageSummary, pageSummaryColumns, recentRevisions } from "../pages/views";

const router = new Hono<AppEnv>();

router.get("/tags", async (c) => {
  const visibility = await visibilityOf(getDb(), principalOf(c));
  const rows = await getDb()
    .select({ tag: sql<string>`unnest(${pages.tags})`.as("tag"), count: sql<number>`count(*)::int` })
    .from(pages)
    .where(visibility.livePages())
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  return c.json({ items: rows });
});

router.get("/tags/:tag/pages", async (c) => {
  const visibility = await visibilityOf(getDb(), principalOf(c));
  // The router decoded the parameter already; decoding again breaks tags with "%".
  const tag = normalizeTag(c.req.param("tag"));
  const rows = await getDb()
    .select({ page: pageSummaryColumns, space: spaces.slug })
    .from(pages)
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    // @> (not = any) so the GIN index on tags finds the pages.
    .where(and(visibility.livePages(), arrayContains(pages.tags, [tag])))
    .orderBy(asc(pages.title));
  return c.json({ items: rows.map((row) => pageSummary(row.page, row.space)) });
});

router.get("/recent", async (c) => {
  const principal = principalOf(c);
  const query = queryOf(c, recentQuerySchema);
  // A space they may not read answers like one that does not exist.
  const spaceId = query.space ? (await spaceContext(getDb(), principal, query.space)).space.id : undefined;
  return c.json({ items: await recentRevisions(getDb(), principal, { spaceId, limit: query.limit }) });
});

export default router;
