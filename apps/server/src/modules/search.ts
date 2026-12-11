import { Hono } from "hono";
import { documentIdSchema, searchQuerySchema } from "@hub/shared/api/search";
import { getDb } from "../db/client";
import type { AppEnv } from "../http/env";
import { notFound } from "../http/errors";
import { queryOf, requireUser } from "../http/middleware";
import { getDocument, searchKnowledge } from "../knowledge/search";

/** Search across the Hub (core): the shared index, by words and by meaning. */
const router = new Hono<AppEnv>();

router.get("/search", async (c) => {
  requireUser(c);
  const query = queryOf(c, searchQuerySchema);
  return c.json(await searchKnowledge(getDb(), query.q, query.limit, c.req.raw.signal));
});

/** A document of the index by its ID (`<source>:<key>`). */
router.get("/search/documents/:id", async (c) => {
  requireUser(c);
  const id = documentIdSchema.safeParse(c.req.param("id"));
  const document = id.success ? await getDocument(getDb(), id.data) : null;
  if (!document) throw notFound("This document does not exist");
  return c.json(document);
});

export default router;
