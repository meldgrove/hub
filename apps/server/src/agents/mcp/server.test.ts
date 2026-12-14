import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AgentPrincipal } from "../principal";
import { createMcpServer } from "./server";
import { failure } from "./tools";

async function connected(register: Parameters<typeof createMcpServer>[1]) {
  const agent = { kind: "agent", grantId: "grant-1", clientName: "Claude" } as AgentPrincipal;
  const server = createMcpServer({ agent, signal: new AbortController().signal }, register);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

describe("the MCP server's tools", () => {
  it("answer an unexpected error briefly instead of passing on its message", async () => {
    const client = await connected([
      {
        instructions: "",
        register(server) {
          server.registerTool("broken", { description: "Fails" }, async () => {
            throw new Error("Failed query: select * from users where email = $1\nparams: ana@example.org");
          });
          server.registerTool("refusing", { description: "Refuses" }, async () => failure("Not yours"));
        },
      },
    ]);
    expect(await client.callTool({ name: "broken", arguments: {} })).toEqual({
      isError: true,
      content: [{ type: "text", text: "Something went wrong. Try again." }],
    });
    expect(await client.callTool({ name: "refusing", arguments: {} })).toEqual({
      isError: true,
      content: [{ type: "text", text: "Not yours" }],
    });
  });
});
