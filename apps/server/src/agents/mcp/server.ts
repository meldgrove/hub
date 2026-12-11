import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config } from "../../config";
import { registerTools, type ToolContext } from "./tools";

export const INSTRUCTIONS = `This server connects you to an organization's Hub: its shared knowledge (the Logbook's decisions, updates and learnings so far) and its people. Everything here is visible to every member of the organization.

Finding: use search for a question or topic (it searches by words and by meaning), then read whole documents with fetch. find_people looks up colleagues and their teams.

Decisions: a decision in force wins over older updates and learnings; the newest decision wins. Never rely on a decision whose status says it was replaced.

Cite: link every claim to its document's url. Say when something is missing; do not guess.`;

/** A new MCP server with the Hub's tools for one request (stateless). */
export function createMcpServer(context: ToolContext): McpServer {
  const server = new McpServer(
    { name: "hub", title: config().APP_NAME, version: "1.0.0" },
    { instructions: INSTRUCTIONS, capabilities: { tools: {} } },
  );
  registerTools(server, context);
  return server;
}
