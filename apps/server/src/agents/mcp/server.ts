import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config } from "../../config";
import { logger } from "../../logger";
import { failure, registerTools, type ModuleTools, type ToolContext } from "./tools";

export const INSTRUCTIONS = `This server connects you to an organization's Hub: its shared knowledge (the Logbook's decisions, updates and learnings so far) and its people. You read what your person may read: most of it every member may read, some only their teams; keep what is only for a team within it.

Finding: use search for a question or topic (it searches by words and by meaning), then read whole documents with fetch. find_people looks up colleagues and their teams.

Decisions: a decision in force wins over older updates and learnings; the newest decision wins. Never rely on a decision whose status says it was replaced.

Cite: link every claim to its document's url. Say when something is missing; do not guess.`;

/**
 * A new MCP server for one request (stateless): the core tools and those of
 * the active modules (`modules`), with their instructions.
 */
export function createMcpServer(context: ToolContext, modules: readonly ModuleTools[] = []): McpServer {
  const instructions = [INSTRUCTIONS, ...modules.map((tools) => tools.instructions)].join("\n\n");
  const server = new McpServer(
    { name: "hub", title: config().APP_NAME, version: "1.0.0" },
    { instructions, capabilities: { tools: {} } },
  );
  guardTools(server, context);
  registerTools(server, context);
  for (const tools of modules) tools.register(server, context);
  return server;
}

/**
 * Tools answer refusals themselves. Anything else a tool throws is logged and
 * the app gets a short answer: the SDK would pass on the error's message,
 * which for a failed query holds the SQL and its parameters.
 */
function guardTools(server: McpServer, context: ToolContext) {
  const register = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    callback: (...args: unknown[]) => unknown,
  ) => unknown;
  const guarded = (name: string, config: unknown, callback: (...args: unknown[]) => unknown) =>
    register(name, config, async (...args: unknown[]) => {
      try {
        return await callback(...args);
      } catch (error) {
        if (!context.signal.aborted) {
          logger.error({ err: error, tool: name, grantId: context.agent.grantId }, "AI app tool failed");
        }
        return failure("Something went wrong. Try again.");
      }
    });
  server.registerTool = guarded as McpServer["registerTool"];
}
