import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { aiClient, type AiConnection } from ".";

const servers: Server[] = [];

/** A local HTTP server that counts its requests and answers with `status` and `headers`. */
async function listen(status: number, headers: Record<string, string> = {}) {
  const seen = { requests: 0, url: "" };
  const server = createServer((_request, response) => {
    seen.requests += 1;
    response.writeHead(status, headers).end("{}");
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  seen.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return seen;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

describe("an AI provider that redirects", () => {
  it.each<AiConnection["kind"]>(["anthropic", "openai_compatible"])(
    "does not get the key and the prompt sent on (%s)",
    async (kind) => {
      const other = await listen(200);
      const provider = await listen(307, { location: `${other.url}/elsewhere` });
      const client = aiClient({ kind, baseUrl: provider.url, model: "test-model", apiKey: "secret-key" });
      const request = client.chatJson({
        model: "test-model",
        system: "Reply with JSON.",
        prompt: "Hello",
        schemaName: "test",
        jsonSchema: { type: "object" },
      });
      await expect(request).rejects.toMatchObject({
        code: "unavailable",
        message: "The provider returned an error (307)",
      });
      expect(provider.requests).toBe(1);
      expect(other.requests).toBe(0);
    },
  );
});
