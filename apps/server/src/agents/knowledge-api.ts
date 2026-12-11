import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  knowledgeSearchSchema,
  MAX_KNOWLEDGE_TEXT,
  type KnowledgeResponse,
  type KnowledgeResult,
} from "@hub/shared/api/agents";
import { getDb, type DbOrTx } from "../db/client";
import type { AppEnv } from "../http/env";
import { jsonBody } from "../http/middleware";
import { excerptFor } from "../knowledge/excerpt";
import { serviceViewer, type Viewer } from "../knowledge/readers";
import {
  bodyMatches,
  documentText,
  documentUrl,
  findKnowledge,
  getDocument,
  withoutHighlights,
} from "../knowledge/search";
import { withActivity } from "./activity";
import { bearerToken } from "./credentials";
import { resolveServiceToken } from "./service-tokens";

/*
 * The knowledge API for bots such as Crew: `POST /api/v1/knowledge/search`
 * with a service token (`Authorization: Bearer hub_svc_…`). Server to
 * server: no cookies, no browser, so it is mounted before the web app's
 * same-origin API. It searches like the Hub's search (words and meaning,
 * without the modules that are off), in what every member may read and what
 * the token's teams read, optionally only in some sources (module IDs) or
 * collections (`itkb`: a Handbook space's name for bots), gives each result
 * the text a bot answers from, and records the search in the activity log.
 * Contract: `docs/agents.md`, Bots.
 */

async function knowledgeResults(
  db: DbOrTx,
  viewer: Viewer,
  query: string,
  limit: number,
  sources: string[] | null,
  signal: AbortSignal,
): Promise<KnowledgeResult[]> {
  const found = await findKnowledge(db, viewer, query, limit, signal, sources);
  const texts = await Promise.all(
    found.items.map(async ({ hit }) => {
      const document = await getDocument(db, viewer, hit.id);
      return document ? documentText(document) : "";
    }),
  );
  // Long texts: also where their body has the words, for the excerpt.
  const long = found.items.filter((_, index) => texts[index]!.length > MAX_KNOWLEDGE_TEXT);
  const inBody = await bodyMatches(
    db,
    viewer,
    query,
    long.map(({ hit }) => hit.id),
  );
  return found.items.map(({ hit, passage, collection }, index) => {
    // A hit found by meaning shows its passage, cut short: the whole passage goes on its own.
    const matched = [inBody.get(hit.id) ?? "", passage === null ? hit.snippet : ""]
      .filter(Boolean)
      .map(withoutHighlights);
    const snippet = withoutHighlights(hit.snippet);
    return {
      id: hit.id,
      title: hit.title,
      url: documentUrl(hit.path),
      // The whole text when it fits; else its start and the parts the search matched.
      text: excerptFor(
        texts[index] || snippet || hit.title,
        MAX_KNOWLEDGE_TEXT,
        matched.join(" … "),
        passage ?? "",
      ),
      section: [hit.ref, hit.type, hit.status].filter(Boolean).join(" · ") || null,
      // A collection's name, as bots ask for it (`itkb`); else the module.
      source: collection ?? hit.source,
      date: hit.date,
    };
  });
}

export function knowledgeApiRoutes() {
  const router = new Hono<AppEnv>();

  router.post("/search", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    const token = bearerToken(c.req.raw.headers);
    const service = token ? await resolveServiceToken(getDb(), token) : null;
    if (!service) {
      return c.json(
        {
          error: {
            code: "unauthorized",
            message:
              "Send a service token from Administration → Service tokens: Authorization: Bearer hub_svc_…",
          },
        },
        401,
        { "WWW-Authenticate": 'Bearer realm="knowledge"' },
      );
    }
    const input = await jsonBody(c, knowledgeSearchSchema);
    const body: KnowledgeResponse = {
      results: await withActivity(
        service,
        { action: "search", query: input.query },
        () =>
          knowledgeResults(
            getDb(),
            serviceViewer(service.teams),
            input.query,
            input.limit,
            input.sources ?? null,
            c.req.raw.signal,
          ),
        (results) => results.length,
      ),
    };
    return c.json(body);
  });

  // Nothing else here falls through to the web app's API.
  router.all("*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));
  return router;
}
