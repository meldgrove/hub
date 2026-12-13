import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { resetConfigForTests } from "../config";
import { getDb, getPool } from "../db/client";
import { agentActivity, oauthClients, oauthGrants } from "../db/schema";
import { indexKnowledge } from "../knowledge/indexer";
import * as search from "../knowledge/search";
import type { KnowledgeSource } from "../knowledge/source";
import { createUser, request, resetDatabase } from "../test/helpers";
import { pendingActivityWrites, pruneActivity } from "./activity";
import { issueCredential } from "./credentials";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));
// The real search, which a test can make fail once.
vi.mock("../knowledge/search", async (importOriginal) => {
  const actual = await importOriginal<typeof search>();
  return {
    ...actual,
    findKnowledge: vi.fn(actual.findKnowledge),
    searchKnowledge: vi.fn(actual.searchKnowledge),
  };
});

const db = getDb();
const MCP_HEADERS = { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
let sequence = 0;

const pages: KnowledgeSource = {
  version: 1,
  keys: async () => ["travel"],
  document: async () => ({
    type: "page",
    ref: "PG-1",
    title: "Travel expenses",
    path: "/pages/travel",
    summary: "How travel is booked and paid.",
    body: "Book trains in second class. Hotels up to 120 euros a night.",
    status: null,
    date: null,
    metadata: {},
    readers: "everyone",
  }),
};

let admin: { id: string };
let ada: { id: string };

beforeEach(async () => {
  await resetDatabase();
  admin = await createUser("superadmin", { name: "Max Admin", email: "max@example.org" });
  ada = await createUser("member", { name: "Ada Lovelace", email: "ada@example.org" });
  await createUser("member", { name: "Grace Hopper", email: "grace@example.org" });
  await indexKnowledge(db, new Map([["pages", pages]]), new AbortController().signal);
});

afterEach(() => {
  delete process.env.ACTIVITY_LOG_DAYS;
  resetConfigForTests();
});

/** An access token of Claude, connected by the person. */
async function claudeToken(userId: string) {
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: "hub_client_claude",
      registration: "dynamic",
      name: "Claude",
      redirectUris: ["https://claude.ai/cb"],
    })
    .returning();
  const [grant] = await db
    .insert(oauthGrants)
    .values({ clientId: client!.id, userId, redirectUri: "https://claude.ai/cb" })
    .returning();
  const access = await issueCredential(db, {
    kind: "oauth_access",
    name: "Claude",
    userId,
    grantId: grant!.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return access;
}

async function tool(token: string, name: string, args: Record<string, unknown>) {
  const response = await request("POST", "/mcp", {
    token,
    body: { jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name, arguments: args } },
    headers: MCP_HEADERS,
  });
  expect(response.status).toBe(200);
}

async function botSearch(token: string, query: string) {
  const response = await request("POST", "/api/v1/knowledge/search", {
    token,
    headers: { origin: "https://crew.example.org" },
    body: { query },
  });
  expect(response.status).toBe(200);
}

const crewToken = async () =>
  (await issueCredential(db, { kind: "service", name: "Crew", userId: null, expiresAt: null })).secret;

const rows = () => db.select().from(agentActivity).orderBy(agentActivity.createdAt);

describe("the activity log", () => {
  it("records what AI apps and bots asked, never what they got", async () => {
    const claude = await claudeToken(ada.id);
    await request("POST", "/mcp", {
      token: claude.secret,
      body: { jsonrpc: "2.0", id: ++sequence, method: "tools/list", params: {} },
      headers: MCP_HEADERS,
    });
    await tool(claude.secret, "search", { query: "hotels per night" });
    await tool(claude.secret, "fetch", { id: "pages:travel" });
    await tool(claude.secret, "fetch", { id: "pages:missing" });
    await tool(claude.secret, "find_people", { query: "grace" });
    await botSearch(await crewToken(), "train class");

    const logged = await rows();
    expect(
      logged.map((row) => [row.channel, row.actor, row.client, row.action, row.query, row.results]),
    ).toEqual([
      ["app", "Ada Lovelace", "Claude", "search", "hotels per night", 1],
      ["app", "Ada Lovelace", "Claude", "fetch", "pages:travel", 1],
      ["app", "Ada Lovelace", "Claude", "fetch", "pages:missing", 0],
      ["app", "Ada Lovelace", "Claude", "find_people", "grace", 1],
      ["bot", "Crew", null, "search", "train class", 1],
    ]);
    expect(logged[0]).toMatchObject({ userId: ada.id, credentialId: claude.id });
    expect(logged[4]!.userId).toBeNull();
    expect(logged.every((row) => row.ms >= 0)).toBe(true);
    // Never the results: no document text, no person found.
    const stored = JSON.stringify(logged);
    expect(stored).not.toContain("120 euros");
    expect(stored).not.toContain("grace@example.org");
  });

  it("shows admins the log, newest first, and finds words in it", async () => {
    const claude = await claudeToken(ada.id);
    await tool(claude.secret, "search", { query: "hotels per night" });
    await botSearch(await crewToken(), "100%_sure");
    await botSearch(await crewToken(), "train class");

    expect((await request("GET", "/api/v1/agents/activity", { userId: ada.id })).status).toBe(403);
    expect((await request("GET", "/api/v1/agents/activity")).status).toBe(401);

    const all = await request("GET", "/api/v1/agents/activity", { userId: admin.id });
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ total: 3, days: 90 });
    expect(all.body.items.map((item: { query: string }) => item.query)).toEqual([
      "train class",
      "100%_sure",
      "hotels per night",
    ]);
    expect(all.body.items[2]).toMatchObject({
      actor: "Ada Lovelace",
      channel: "app",
      client: "Claude",
      action: "search",
      results: 1,
      ms: expect.any(Number),
      createdAt: expect.any(String),
    });

    const find = async (q: string) =>
      (
        await request("GET", `/api/v1/agents/activity?q=${encodeURIComponent(q)}`, { userId: admin.id })
      ).body.items.map((item: { query: string }) => item.query);
    expect(await find("ada")).toEqual(["hotels per night"]);
    expect(await find("claude")).toEqual(["hotels per night"]);
    expect(await find("crew")).toEqual(["train class", "100%_sure"]);
    expect(await find("%_")).toEqual(["100%_sure"]);

    const page = await request("GET", "/api/v1/agents/activity?limit=1&offset=1", { userId: admin.id });
    expect(page.body.total).toBe(3);
    expect(page.body.items.map((item: { query: string }) => item.query)).toEqual(["100%_sure"]);
  });

  it("records requests that failed as failed", async () => {
    vi.mocked(search.findKnowledge).mockRejectedValueOnce(new Error("The embedding service is down"));
    const bot = await request("POST", "/api/v1/knowledge/search", {
      token: await crewToken(),
      headers: { origin: "https://crew.example.org" },
      body: { query: "train class" },
    });
    expect(bot.status).toBe(500);
    vi.mocked(search.searchKnowledge).mockRejectedValueOnce(new Error("The embedding service is down"));
    const claude = await claudeToken(ada.id);
    await tool(claude.secret, "search", { query: "hotels per night" });

    expect((await rows()).map((row) => [row.channel, row.action, row.query, row.results])).toEqual([
      ["bot", "search", "train class", null],
      ["app", "search", "hotels per night", null],
    ]);
    const list = await request("GET", "/api/v1/agents/activity", { userId: admin.id });
    expect(list.body.items.map((item: { results: number | null }) => item.results)).toEqual([null, null]);
  });

  it("keeps answering while the log table is locked, with more requests than connections", async () => {
    const crew = await crewToken();
    const locker = await getPool().connect();
    try {
      await locker.query("begin");
      await locker.query("lock table agent_activity in access exclusive mode");
      const started = performance.now();
      // 12 requests, 10 connections, one of them holding the lock.
      const answers = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          request("POST", "/api/v1/knowledge/search", {
            token: crew,
            headers: { origin: "https://crew.example.org" },
            body: { query: `question ${index}` },
          }),
        ),
      );
      expect(answers.map((answer) => answer.status)).toEqual(Array(12).fill(200));
      expect(performance.now() - started).toBeLessThan(10_000);
      // The database cancels the waiting writes: their connections come back.
      await vi.waitFor(() => expect(pendingActivityWrites()).toBe(0), { timeout: 5000 });
    } finally {
      await locker.query("rollback");
      locker.release();
    }
    expect(await rows()).toEqual([]);
    await botSearch(crew, "after the lock");
    expect((await rows()).map((row) => row.query)).toEqual(["after the lock"]);
  });

  it("keeps entries ACTIVITY_LOG_DAYS days, and records nothing with 0", async () => {
    const crew = await crewToken();
    await botSearch(crew, "old question");
    await botSearch(crew, "new question");
    await db
      .update(agentActivity)
      .set({ createdAt: sql`now() - interval '91 days'` })
      .where(eq(agentActivity.query, "old question"));
    expect(await pruneActivity(db)).toBe(1);
    expect((await rows()).map((row) => row.query)).toEqual(["new question"]);

    process.env.ACTIVITY_LOG_DAYS = "0";
    resetConfigForTests();
    await botSearch(crew, "not recorded");
    const claude = await claudeToken(ada.id);
    await tool(claude.secret, "search", { query: "not recorded either" });
    expect((await rows()).map((row) => row.query)).toEqual(["new question"]);
    expect(await pruneActivity(db)).toBe(1);
    expect(await rows()).toEqual([]);
    const list = await request("GET", "/api/v1/agents/activity", { userId: admin.id });
    expect(list.body).toMatchObject({ items: [], total: 0, days: 0 });
  });
});
