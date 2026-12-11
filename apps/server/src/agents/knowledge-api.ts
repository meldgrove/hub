import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  knowledgeSearchSchema,
  MAX_KNOWLEDGE_TEXT,
  type KnowledgeResponse,
  type KnowledgeResult,
} from "@hub/shared/api/agents";
import { config } from "../config";
import { getDb, type DbOrTx } from "../db/client";
import type { AppEnv } from "../http/env";
import { jsonBody } from "../http/middleware";
import { excerptFor } from "../knowledge/excerpt";
import {
  bodyMatches,
  documentText,
  findKnowledge,
  getDocument,
  withoutHighlights,
} from "../knowledge/search";
import { recordActivity } from "./activity";
import { bearerToken } from "./credentials";
import { resolveServiceToken } from "./service-tokens";

/*
 * The knowledge API for bots such as Crew: `POST /api/v1/knowledge/search`
 * with a service token (`Authorization: Bearer hub_svc_…`). Server to
 * server: no cookies, no browser, so it is mounted before the web app's
 * same-origin API. It searches like the Hub's search (words and meaning,
 * without the modules that are off) and gives each result the text a bot
 * answers from, and records the search in the activity log. Contract:
 * `docs/agents.md`, Bots.
 */

async function knowledgeResults(
  db: DbOrTx,
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<KnowledgeResult[]> {
  const found = await findKnowledge(db, query, limit, signal);
  const texts = await Promise.all(
    found.items.map(async ({ hit }) => {
      const document = await getDocument(db, hit.id);
      return document ? documentText(document) : "";
    }),
  );
  // Long texts: also where their body has the words, for the excerpt.
  const long = found.items.filter((_, index) => texts[index]!.length > MAX_KNOWLEDGE_TEXT);
  const inBody = await bodyMatches(
    db,
    query,
    long.map(({ hit }) => hit.id),
  );
  return found.items.map(({ hit, passage }, index) => {
    // A hit found by meaning shows its passage, cut short: the whole passage goes on its own.
    const matched = [inBody.get(hit.id) ?? "", passage === null ? hit.snippet : ""]
      .filter(Boolean)
      .map(withoutHighlights);
    const snippet = withoutHighlights(hit.snippet);
    return {
      id: hit.id,
      title: hit.title,
      url: `${config().APP_URL}${hit.path}`,
      // The whole text when it fits; else its start and the parts the search matched.
      text: excerptFor(
        texts[index] || snippet || hit.title,
        MAX_KNOWLEDGE_TEXT,
        matched.join(" … "),
        passage ?? "",
      ),
      section: [hit.ref, hit.type, hit.status].filter(Boolean).join(" · ") || null,
      source: hit.source,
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
    const started = performance.now();
    const body: KnowledgeResponse = {
      results: await knowledgeResults(getDb(), input.query, input.limit, c.req.raw.signal),
    };
    await recordActivity(getDb(), service, {
      action: "search",
      query: input.query,
      results: body.results.length,
      ms: performance.now() - started,
    });
    return c.json(body);
  });

  // Nothing else here falls through to the web app's API.
  router.all("*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));
  return router;
}
