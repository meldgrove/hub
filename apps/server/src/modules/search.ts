import { Hono } from "hono";
import { documentIdSchema, memberSearchSchema } from "@hub/shared/api/search";
import { getDb } from "../db/client";
import type { AppEnv } from "../http/env";
import { notFound } from "../http/errors";
import { queryOf, requireUser } from "../http/middleware";
import { personViewer } from "../knowledge/readers";
import { getDocument, memberSearch, searchOptions } from "../knowledge/search";

/** Search across the Hub (core): the shared index, by words and by meaning, in what the person may read. */
const router = new Hono<AppEnv>();

router.get("/search", async (c) => {
  const principal = requireUser(c);
  const query = queryOf(c, memberSearchSchema);
  const viewer = await personViewer(getDb(), principal.id);
  query.timeZone ??= principal.timeZone ?? "UTC";
  return c.json(await memberSearch(getDb(), viewer, query, c.req.raw.signal));
});

router.get("/search/filters", async (c) => {
  const principal = requireUser(c);
  const viewer = await personViewer(getDb(), principal.id);
  return c.json(await searchOptions(getDb(), viewer));
});

/** A document of the index by its ID (`<source>:<key>`). */
router.get("/search/documents/:id", async (c) => {
  const principal = requireUser(c);
  const id = documentIdSchema.safeParse(c.req.param("id"));
  const document = id.success
    ? await getDocument(getDb(), await personViewer(getDb(), principal.id), id.data)
    : null;
  if (!document) throw notFound("This document does not exist");
  return c.json(document);
});

export default router;
