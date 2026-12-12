import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { config } from "../../config";
import { activeModules, type ServerModule } from "../../core/modules";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { AppError } from "../../http/errors";
import { bearerToken, resolveBearer } from "../credentials";
import { publicCors } from "../oauth/routes";
import type { AgentPrincipal } from "../principal";
import { createMcpServer } from "./server";

/**
 * The Model Context Protocol endpoint for AI apps, at /mcp (docs/agents.md).
 *
 * - Streamable HTTP transport, stateless: every POST gets a new server and
 *   transport; answers are JSON. GET (event streams) and DELETE (sessions)
 *   answer 405.
 * - Access tokens of connected apps only (OAuth); session cookies do not
 *   count. Without one: 401 with the protected resource metadata, so apps
 *   can start the sign-in.
 */

const UNAUTHORIZED = -32001;
const METHOD_NOT_ALLOWED = -32000;

function rpcError(
  c: Context<AppEnv>,
  status: 401 | 405,
  error: { code: number; message: string; data?: { code: string } },
  headers: Record<string, string>,
) {
  return c.json({ jsonrpc: "2.0", error, id: null }, status, headers);
}

/** `modules`: every module; the tools of the active ones are offered. */
export function mcpRoutes(modules: readonly ServerModule[]) {
  const mcp = new Hono<AppEnv>();
  mcp.use("*", publicCors);

  mcp.post("/", bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
    c.header("cache-control", "private, no-store");
    const token = bearerToken(c.req.raw.headers);
    let agent: AgentPrincipal | null = null;
    let refusal = { message: "Sign in: connect this app to the Hub", code: "unauthorized" };
    try {
      agent = token ? await resolveBearer(getDb(), token) : null;
    } catch (error) {
      // The person has to sign in to the Hub again (sign_in_needed): say so.
      if (!(error instanceof AppError) || error.status !== 401) throw error;
      refusal = { message: error.message, code: error.code };
    }
    if (!agent) {
      const error = { code: UNAUTHORIZED, message: refusal.message, data: { code: refusal.code } };
      return rpcError(c, 401, error, {
        "WWW-Authenticate": `Bearer resource_metadata="${config().APP_URL}/.well-known/oauth-protected-resource/mcp"`,
      });
    }
    const active = await activeModules(getDb());
    const candidates = modules.flatMap((module) =>
      module.mcp && (module.core || active.has(module.id)) ? [module.mcp] : [],
    );
    const context = { agent, signal: c.req.raw.signal };
    const tools = [];
    for (const group of candidates) {
      if (!group.available || (await group.available(context, c.req.raw))) tools.push(group);
    }
    const server = createMcpServer(context, tools);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });

  mcp.all("/", (c) =>
    rpcError(
      c,
      405,
      {
        code: METHOD_NOT_ALLOWED,
        message: "Method not allowed: this server is stateless; send POST requests.",
      },
      { Allow: "POST" },
    ),
  );

  return mcp;
}
