import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { config } from "../../config";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { AppError } from "../../http/errors";
import { resolveBearer } from "../credentials";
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

/** The token of `Authorization: Bearer <token>`, or null. */
export function bearerToken(headers: Headers): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(headers.get("authorization") ?? "");
  return match ? match[1]! : null;
}

export function mcpRoutes() {
  const mcp = new Hono<AppEnv>();
  mcp.use("*", publicCors);

  mcp.post("/", bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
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
    const server = createMcpServer({ agent, signal: c.req.raw.signal });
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
