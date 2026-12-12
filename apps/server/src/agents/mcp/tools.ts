import { z } from "zod";
import { and, asc, ilike, isNotNull, or } from "drizzle-orm";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { documentIdSchema } from "@hub/shared/api/search";
import { getDb } from "../../db/client";
import { users } from "../../db/schema";
import { teamsOf } from "../../directory/teams";
import { personViewer } from "../../knowledge/readers";
import {
  documentText,
  documentUrl,
  getDocument,
  searchKnowledge,
  withoutHighlights,
} from "../../knowledge/search";
import { withActivity } from "../activity";
import type { AgentPrincipal } from "../principal";

/**
 * The tools of the MCP server. They read what the app's person may read:
 * the shared index (search, fetch) and the people list. Each call is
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

/**
 * Tools a module adds to the MCP server (`mcp` in its `ServerModule`). They
 * are offered while the module is active, act as the app's person and
 * record each call with `withActivity`.
 */
export type ModuleTools = {
  /** A paragraph for the server's instructions: what the tools are for. */
  instructions: string;
  /** Personal tools may require a separate, live connection permission. */
  available?(context: ToolContext, request: Request): Promise<boolean>;
  register(server: McpServer, context: ToolContext): void;
};

/** A successful answer: JSON, as text and as `structuredContent`. */
export function ok(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

/** A refusal the app shows its person or acts on. */
export function failure(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

export const READ = { readOnlyHint: true, openWorldHint: false } as const;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);

/** The core tools: search, fetch and find_people. */
export function registerTools(server: McpServer, context: ToolContext) {
  const db = getDb();

  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        "Searches the organization's Hub by words and by meaning: decisions, updates and learnings of the Logbook, pages of the Handbook, and projects and tasks. Returns documents with id, title, url, a short text, source, type, ref (e.g. LB-12), status and date. Read one in full with fetch.",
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
      const found = await withActivity(
        context.agent,
        { action: "search", query },
        async () =>
          searchKnowledge(
            db,
            await personViewer(db, context.agent.user.id),
            query,
            limit ?? 10,
            context.signal,
          ),
        (value) => value.items.length,
      );
      return ok({
        results: found.items.map((hit) => ({
          id: hit.id,
          title: hit.title,
          url: documentUrl(hit.path),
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
        "Reads one document in full by its id from search (e.g. logbook:… or handbook:…). Returns id, title, text, url and metadata (source, type, ref, status, date and facts such as the team).",
      inputSchema: { id: z.string().min(1).max(300).describe("The document's id") },
      annotations: READ,
    },
    async ({ id }) => {
      const document = await withActivity(
        context.agent,
        { action: "fetch", query: id },
        async () =>
          documentIdSchema.safeParse(id).success
            ? await getDocument(db, await personViewer(db, context.agent.user.id), id)
            : null,
        (value) => (value ? 1 : 0),
      );
      if (!document) {
        return failure("This document does not exist, its module is turned off, or you may not read it.");
      }
      return ok({
        id: document.id,
        title: document.title,
        text: documentText(document),
        url: documentUrl(document.path),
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
      const pattern = `%${escapeLike(query)}%`;
      const { rows, memberships } = await withActivity(
        context.agent,
        { action: "find_people", query },
        async () => {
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
          return { rows, memberships };
        },
        (value) => value.rows.length,
      );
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
