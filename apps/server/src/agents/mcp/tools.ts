import { z } from "zod";
import { and, asc, ilike, isNotNull, or } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { documentIdSchema } from "@hub/shared/api/search";
import { config } from "../../config";
import { getDb } from "../../db/client";
import { users } from "../../db/schema";
import { teamsOf } from "../../directory/teams";
import { documentText, getDocument, searchKnowledge, withoutHighlights } from "../../knowledge/search";
import { recordActivity } from "../activity";
import type { AgentPrincipal } from "../principal";

/**
 * The tools of the MCP server. They read what every member of the Hub may
 * read: the shared index (search, fetch) and the people list. Each call is
 * recorded in the activity log (`../activity.ts`). `search` and
 * `fetch` follow the shape ChatGPT expects for company knowledge and deep
 * research (id, title, url; id, title, text, url, metadata). Results are
 * JSON, as text and as `structuredContent`.
 */

/** What a tool call needs besides its arguments. */
export type ToolContext = {
  agent: AgentPrincipal;
  /** Aborted when the app gives up on the request. */
  signal: AbortSignal;
};

function ok(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

function failure(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

const READ = { readOnlyHint: true, openWorldHint: false } as const;

const urlOf = (path: string) => `${config().APP_URL}${path}`;
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

export function registerTools(server: McpServer, context: ToolContext) {
  const db = getDb();

  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        "Searches the organization's Hub by words and by meaning: decisions, updates and learnings of the Logbook so far. Returns documents with id, title, url, a short text, source, type, ref (e.g. LB-12), status and date. Read one in full with fetch.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe("Words or a question, or a reference such as LB-12"),
        limit: z.number().int().min(1).max(50).optional().describe("Most results (default 10)"),
      },
      annotations: READ,
    },
    async ({ query, limit }) => {
      const started = performance.now();
      const found = await searchKnowledge(db, query, limit ?? 10, context.signal);
      await recordActivity(db, context.agent, {
        action: "search",
        query,
        results: found.items.length,
        ms: performance.now() - started,
      });
      return ok({
        results: found.items.map((hit) => ({
          id: hit.id,
          title: hit.title,
          url: urlOf(hit.path),
          text: withoutHighlights(hit.snippet),
          source: hit.source,
          type: hit.type,
          ref: hit.ref,
          status: hit.status,
          date: hit.date,
        })),
        by_meaning: found.semantic,
      });
    },
  );

  server.registerTool(
    "fetch",
    {
      title: "Fetch",
      description:
        "Reads one document in full by its id from search (e.g. logbook:…). Returns id, title, text, url and metadata (source, type, ref, status, date and facts such as the team).",
      inputSchema: { id: z.string().min(1).max(300).describe("The document's id") },
      annotations: READ,
    },
    async ({ id }) => {
      const started = performance.now();
      const document = documentIdSchema.safeParse(id).success ? await getDocument(db, id) : null;
      await recordActivity(db, context.agent, {
        action: "fetch",
        query: id,
        results: document ? 1 : 0,
        ms: performance.now() - started,
      });
      if (!document) return failure("This document does not exist, or its module is turned off.");
      return ok({
        id: document.id,
        title: document.title,
        text: documentText(document),
        url: urlOf(document.path),
        metadata: {
          source: document.source,
          type: document.type,
          ref: document.ref,
          status: document.status,
          date: document.date,
          ...document.metadata,
        },
      });
    },
  );

  server.registerTool(
    "find_people",
    {
      title: "Find people",
      description:
        "Looks up colleagues with access to the Hub by name or email address. Returns name, email and teams.",
      inputSchema: { query: z.string().trim().min(1).max(100).describe("A name or email address") },
      annotations: READ,
    },
    async ({ query }) => {
      const started = performance.now();
      const pattern = `%${escapeLike(query)}%`;
      const rows = await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(and(isNotNull(users.role), or(ilike(users.name, pattern), ilike(users.email, pattern))))
        .orderBy(asc(users.name), asc(users.email))
        .limit(25);
      const memberships = await teamsOf(
        db,
        rows.map((row) => row.id),
      );
      await recordActivity(db, context.agent, {
        action: "find_people",
        query,
        results: rows.length,
        ms: performance.now() - started,
      });
      return ok({
        people: rows.map((row) => ({
          name: row.name,
          email: row.email,
          teams: (memberships.get(row.id) ?? []).map((team) => team.name),
        })),
      });
    },
  );
}
