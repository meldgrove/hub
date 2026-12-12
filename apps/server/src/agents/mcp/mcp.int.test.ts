import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { HIGHLIGHT_END, HIGHLIGHT_START } from "@hub/shared/api/search";
import { resetConfigForTests } from "../../config";
import { enableModule } from "../../core/modules";
import { getDb } from "../../db/client";
import { credentials, oauthClients, oauthGrants, teams, users, userTeams } from "../../db/schema";
import { indexKnowledge } from "../../knowledge/indexer";
import type { KnowledgeSource, SourceDocument } from "../../knowledge/source";
import { createUser, request, resetDatabase } from "../../test/helpers";
import { issueCredential } from "../credentials";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

const db = getDb();
const MCP_HEADERS = { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
let sequence = 0;

async function rpc(token: string | undefined, method: string, params: Record<string, unknown> = {}) {
  return request("POST", "/mcp", {
    token,
    body: { jsonrpc: "2.0", id: ++sequence, method, params },
    headers: MCP_HEADERS,
  });
}

type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
};

async function call(token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const response = await rpc(token, "tools/call", { name, arguments: args });
  expect(response.status).toBe(200);
  expect(response.body.error).toBeUndefined();
  return response.body.result as ToolResult;
}

/** The structured result of a successful tool call. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read results loosely
async function data(token: string, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = await call(token, name, args);
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  return result.structuredContent;
}

/** Connects an app for the person (as the consent screen would) and returns an access token. */
async function connectApp(userId: string, name = "Claude") {
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: `hub_client_${name}`,
      registration: "dynamic",
      name,
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    })
    .returning();
  const [grant] = await db
    .insert(oauthGrants)
    .values({ clientId: client!.id, userId, redirectUri: "https://claude.ai/api/mcp/auth_callback" })
    .returning();
  const access = await issueCredential(db, {
    kind: "oauth_access",
    name,
    userId,
    grantId: grant!.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return { token: access.secret, credentialId: access.id, grantId: grant!.id };
}

/** Finance's own page: for its team only. */
let financeTeam: string;
const budget = (): SourceDocument => ({
  type: "page",
  ref: "PG-2",
  title: "Finance budget",
  path: "/pages/budget",
  summary: "The budget of each team per quarter.",
  body: "",
  status: null,
  date: null,
  metadata: {},
  readers: { teams: [financeTeam], people: [] },
});

const pages: KnowledgeSource = {
  version: 1,
  keys: async () => ["travel", "draft", "budget"],
  document: async (_db, key): Promise<SourceDocument | null> =>
    key === "budget"
      ? budget()
      : key === "travel"
        ? {
            type: "page",
            ref: "PG-1",
            title: "Travel expenses",
            path: "/pages/travel",
            summary: "How travel is booked and paid.",
            body: "Book trains in second class. Hotels up to 120 euros a night.",
            status: "published",
            date: new Date("2026-11-01T09:00:00.000Z"),
            metadata: { team: "Finance" },
            readers: "everyone",
          }
        : null,
};

let ada: { id: string };

beforeEach(async () => {
  await resetDatabase();
  ada = await createUser("member", { name: "Ada Lovelace", email: "ada@example.org" });
  const [team] = await db.insert(teams).values({ directoryId: "/finance", name: "Finance" }).returning();
  financeTeam = team!.id;
  await db.insert(userTeams).values({ userId: ada.id, teamId: team!.id });
  await createUser(null, { name: "Ada Nobody", email: "ada.nobody@example.org" });
  await indexKnowledge(db, new Map([["pages", pages]]), new AbortController().signal);
});

afterEach(() => {
  delete process.env.DIRECTORY;
  resetConfigForTests();
});

describe("the MCP endpoint", () => {
  it("asks apps without a valid access token to sign in", async () => {
    for (const token of [undefined, "hub_at_unknown", "not-a-hub-token"]) {
      const response = await rpc(token, "tools/list");
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(
        'Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"',
      );
      expect(response.body).toMatchObject({
        jsonrpc: "2.0",
        error: { code: -32001, data: { code: "unauthorized" } },
      });
    }
    // A session cookie is no access token: the web app's own sign-in does not count.
    const withSession = await request("POST", "/mcp", {
      userId: ada.id,
      body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      headers: MCP_HEADERS,
    });
    expect(withSession.status).toBe(401);
    // Stateless: no event streams, no sessions.
    expect((await request("GET", "/mcp", { headers: MCP_HEADERS })).status).toBe(405);
    expect((await request("DELETE", "/mcp", { headers: MCP_HEADERS })).status).toBe(405);
  });

  it("neither advertises nor accepts the removed project tools", async () => {
    const { token } = await connectApp(ada.id);
    const tools = await rpc(token, "tools/list");
    const advertised = tools.body.result.tools.map((tool: { name: string }) => tool.name);
    for (const name of [
      "list_projects",
      "get_project",
      "list_tasks",
      "get_task",
      "create_task",
      "update_task",
      "add_comment",
    ]) {
      expect(advertised).not.toContain(name);
      const attempt = await rpc(token, "tools/call", { name, arguments: {} });
      expect(attempt.body.result?.isError ?? Boolean(attempt.body.error)).toBe(true);
    }
    expect((await call(token, "fetch", { id: "projects:task-1" })).isError).toBe(true);
  });

  it("lists read-only tools and answers search, fetch and find_people", async () => {
    // The core tools only: modules add their own (handbook/tools.int.test.ts,
    // meetings.int.test.ts).
    await enableModule(db, "meetings", false);
    await enableModule(db, "handbook", false);
    const { token, credentialId } = await connectApp(ada.id);
    const initialized = await rpc(token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(initialized.body.result.serverInfo).toMatchObject({ name: "hub" });
    expect(initialized.body.result.instructions).toContain("search");

    const tools = await rpc(token, "tools/list");
    const listed = tools.body.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(listed.map((tool) => tool.name)).toEqual(["search", "fetch", "find_people"]);
    expect(listed.every((tool) => tool.annotations.readOnlyHint)).toBe(true);

    const found = await data(token, "search", { query: "hotels" });
    expect(found).toEqual({
      results: [
        {
          id: "pages:travel",
          title: "Travel expenses",
          url: "http://localhost:3000/pages/travel",
          text: expect.stringContaining("Hotels up to 120 euros"),
          source: "pages",
          type: "page",
          ref: "PG-1",
          status: "published",
          date: "2026-11-01T09:00:00.000Z",
        },
      ],
      by_meaning: false,
    });
    // Highlight marks are for the web app only.
    expect(found.results[0].text).not.toContain(HIGHLIGHT_START);
    expect(found.results[0].text).not.toContain(HIGHLIGHT_END);

    expect(await data(token, "fetch", { id: "pages:travel" })).toEqual({
      id: "pages:travel",
      title: "Travel expenses",
      text: "How travel is booked and paid.\n\nBook trains in second class. Hotels up to 120 euros a night.",
      url: "http://localhost:3000/pages/travel",
      metadata: {
        source: "pages",
        type: "page",
        ref: "PG-1",
        status: "published",
        date: "2026-11-01T09:00:00.000Z",
        team: "Finance",
      },
    });
    for (const id of ["pages:unknown", "no id at all"]) {
      const missing = await call(token, "fetch", { id });
      expect(missing.isError).toBe(true);
      expect(missing.content[0]!.text).toContain("does not exist");
    }

    // What the person's teams read too, and only for them.
    const own = await data(token, "search", { query: "budget" });
    expect(own.results.map((result: { id: string }) => result.id)).toEqual(["pages:budget"]);
    expect(await data(token, "fetch", { id: "pages:budget" })).toMatchObject({ title: "Finance budget" });
    const grace = await createUser("member", { name: "Grace", email: "grace@example.org" });
    const other = await connectApp(grace.id, "Le Chat");
    expect((await data(other.token, "search", { query: "budget" })).results).toEqual([]);
    const hidden = await call(other.token, "fetch", { id: "pages:budget" });
    expect(hidden.isError).toBe(true);
    expect(hidden.content[0]!.text).toContain("may not read it");

    // Only people with access; "%" is a character, not a wildcard.
    expect(await data(token, "find_people", { query: "ada" })).toEqual({
      people: [{ name: "Ada Lovelace", email: "ada@example.org", teams: ["Finance"] }],
    });
    expect(await data(token, "find_people", { query: "%" })).toEqual({ people: [] });

    const [used] = await db.select().from(credentials).where(eq(credentials.id, credentialId));
    expect(used!.lastUsedAt).not.toBeNull();
  });

  it("stops when the app is disconnected or its person loses access", async () => {
    const claude = await connectApp(ada.id);
    expect((await rpc(claude.token, "tools/list")).status).toBe(200);

    // The directory took the role away.
    await db.update(users).set({ role: null }).where(eq(users.id, ada.id));
    expect((await rpc(claude.token, "tools/list")).status).toBe(401);
    await db.update(users).set({ role: "member" }).where(eq(users.id, ada.id));
    expect((await rpc(claude.token, "tools/list")).status).toBe(200);

    // Roles from the sign-in (DIRECTORY=oidc) count only as long as a session could rely on them.
    await db
      .update(users)
      .set({ roleCheckedAt: new Date(Date.now() - 8 * 86_400_000) })
      .where(eq(users.id, ada.id));
    const stale = await rpc(claude.token, "tools/list");
    expect(stale.status).toBe(401);
    expect(stale.body.error).toMatchObject({
      message: expect.stringContaining("Sign in to Hub again"),
      data: { code: "sign_in_needed" },
    });
    // A changed source cannot authorize the old session, even with fresh claims.
    process.env.DIRECTORY = "keycloak";
    resetConfigForTests();
    await db.update(users).set({ roleCheckedAt: new Date() }).where(eq(users.id, ada.id));
    expect((await rpc(claude.token, "tools/list")).status).toBe(401);
    delete process.env.DIRECTORY;
    resetConfigForTests();

    // Disconnected in My settings.
    const apps = await request("GET", "/api/v1/agents/apps", { userId: ada.id });
    expect(apps.body).toEqual({
      items: [
        {
          id: claude.grantId,
          name: "Claude",
          clientHost: null,
          connectedAt: expect.any(String),
          lastUsedAt: expect.any(String),
        },
      ],
      mcpUrl: "http://localhost:3000/mcp",
    });
    const other = await createUser("member");
    expect(
      (await request("DELETE", `/api/v1/agents/apps/${claude.grantId}`, { userId: other.id })).status,
    ).toBe(404);
    expect(
      (await request("DELETE", `/api/v1/agents/apps/${claude.grantId}`, { userId: ada.id })).status,
    ).toBe(204);
    expect((await rpc(claude.token, "tools/list")).status).toBe(401);
    expect((await request("GET", "/api/v1/agents/apps", { userId: ada.id })).body.items).toEqual([]);
  });
});
