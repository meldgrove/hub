import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { HIGHLIGHT_START } from "@hub/shared/api/search";
import { enableModule } from "../core/modules";
import { getDb } from "../db/client";
import { auditLog, credentials } from "../db/schema";
import { indexKnowledge } from "../knowledge/indexer";
import type { KnowledgeSource, SourceDocument } from "../knowledge/source";
import { createUser, request, resetDatabase } from "../test/helpers";
import { issueCredential } from "./credentials";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

const db = getDb();
const SEARCH = "/api/v1/knowledge/search";
/** Bots call from their own server: another origin, or none. */
const BOT = { origin: "https://crew.example.org" };

const filler = (label: string) => `## ${label}\n\n${"Background that answers nothing here. ".repeat(80)}`;

const documents: Record<string, SourceDocument> = {
  travel: {
    type: "page",
    ref: "PG-1",
    title: "Travel expenses",
    path: "/pages/travel",
    summary: "How travel is booked and paid.",
    body: "Book trains in second class. Hotels up to 120 euros a night.",
    status: "published",
    date: new Date("2026-11-01T09:00:00.000Z"),
    metadata: {},
  },
  laptops: {
    type: "page",
    ref: "PG-2",
    title: "Laptops",
    path: "/pages/laptops",
    summary: "Which laptops the IT team orders.",
    body: [
      filler("Models"),
      filler("Setup"),
      "## Returns\n\nReturn a broken laptop to the IT desk within three weekdays.",
    ].join("\n\n"),
    status: null,
    date: null,
    metadata: {},
  },
};

const pages: KnowledgeSource = {
  version: 1,
  keys: async () => Object.keys(documents),
  document: async (_db, key) => documents[key] ?? null,
};

/** A source with a module's name, to turn off. */
const logbook: KnowledgeSource = {
  version: 1,
  keys: async () => ["decision"],
  document: async (): Promise<SourceDocument> => ({
    type: "decision",
    ref: "LB-1",
    title: "Meeting rooms are booked in Google Calendar",
    path: "/logbook/LB-1",
    summary: "Book meeting rooms in Google Calendar.",
    body: "",
    status: "accepted",
    date: null,
    metadata: {},
  }),
};

let admin: { id: string };
let member: { id: string };

beforeEach(async () => {
  await resetDatabase();
  admin = await createUser("admin", { name: "Ada Admin", email: "ada@example.org" });
  member = await createUser("member", { name: "Max Member", email: "max@example.org" });
  await indexKnowledge(
    db,
    new Map([
      ["pages", pages],
      ["logbook", logbook],
    ]),
    new AbortController().signal,
  );
});

async function newToken(body: Record<string, unknown> = { name: "Crew" }) {
  const created = await request("POST", "/api/v1/agents/service-tokens", { userId: admin.id, body });
  expect(created.status).toBe(201);
  return created.body as { id: string; secret: string; expiresAt: string | null; prefix: string };
}

describe("service tokens", () => {
  it("are created, listed and revoked by admins only, and stored as hashes", async () => {
    expect((await request("GET", "/api/v1/agents/service-tokens", { userId: member.id })).status).toBe(403);
    const refused = await request("POST", "/api/v1/agents/service-tokens", {
      userId: member.id,
      body: { name: "Crew" },
    });
    expect(refused.status).toBe(403);
    expect((await request("GET", "/api/v1/agents/service-tokens")).status).toBe(401);

    const before = Date.now();
    const created = await newToken();
    expect(created).toMatchObject({ name: "Crew", createdBy: "ada@example.org", lastUsedAt: null });
    expect(created.secret).toMatch(/^hub_svc_[\w-]{43}$/);
    expect(created.prefix).toBe(`${created.secret.slice(0, 12)}…`);
    const days = (new Date(created.expiresAt!).getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);

    const [row] = await db.select().from(credentials).where(eq(credentials.id, created.id));
    expect(row).toMatchObject({ kind: "service", userId: null, createdById: admin.id });
    expect(row!.tokenHash).toBe(createHash("sha256").update(created.secret).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(created.secret);

    const forever = await newToken({ name: "Reports", expiresInDays: null });
    expect(forever.expiresAt).toBeNull();
    const invalid = await request("POST", "/api/v1/agents/service-tokens", {
      userId: admin.id,
      body: { name: "  ", expiresInDays: 0 },
    });
    expect(invalid.status).toBe(422);
    expect(Object.keys(invalid.body.error.fields).sort()).toEqual(["expiresInDays", "name"]);

    const list = await request("GET", "/api/v1/agents/service-tokens", { userId: admin.id });
    expect(list.status).toBe(200);
    expect(list.body.searchUrl).toBe("http://localhost:3000/api/v1/knowledge/search");
    expect(list.body.items.map((item: { name: string }) => item.name)).toEqual(["Reports", "Crew"]);
    expect(JSON.stringify(list.body)).not.toContain(created.secret);
    expect(list.body.items[0]).not.toHaveProperty("secret");

    const other = await request("DELETE", `/api/v1/agents/service-tokens/${admin.id}`, { userId: admin.id });
    expect(other.status).toBe(404);
    expect(
      (await request("DELETE", `/api/v1/agents/service-tokens/${created.id}`, { userId: member.id })).status,
    ).toBe(403);
    expect(
      (await request("DELETE", `/api/v1/agents/service-tokens/${created.id}`, { userId: admin.id })).status,
    ).toBe(204);
    expect(
      (await request("DELETE", `/api/v1/agents/service-tokens/${created.id}`, { userId: admin.id })).status,
    ).toBe(404);
    const after = await request("GET", "/api/v1/agents/service-tokens", { userId: admin.id });
    expect(after.body.items.map((item: { name: string }) => item.name)).toEqual(["Reports"]);

    const entries = await db.select().from(auditLog);
    expect(entries.map((entry) => [entry.action, entry.summary, entry.actorEmail])).toEqual(
      expect.arrayContaining([
        ["service_token.created", "Created the service token “Crew”", "ada@example.org"],
        ["service_token.created", "Created the service token “Reports”", "ada@example.org"],
        ["service_token.revoked", "Revoked the service token “Crew”", "ada@example.org"],
      ]),
    );
    expect(JSON.stringify(entries)).not.toContain(created.secret);
  });
});

describe("the knowledge API", () => {
  it("searches with a service token from another server", async () => {
    const { id, secret } = await newToken();
    const response = await request("POST", SEARCH, {
      token: secret,
      headers: BOT,
      body: { query: "hotels per night" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.body.results[0]).toEqual({
      id: "pages:travel",
      title: "Travel expenses",
      url: "http://localhost:3000/pages/travel",
      text: "How travel is booked and paid.\n\nBook trains in second class. Hotels up to 120 euros a night.",
      section: "PG-1 · page · published",
      source: "pages",
      date: "2026-11-01T09:00:00.000Z",
    });
    const [row] = await db.select().from(credentials).where(eq(credentials.id, id));
    expect(row!.lastUsedAt).not.toBeNull();

    // A reference, and a limit sent as text (bots fill in body templates).
    const byRef = await request("POST", SEARCH, {
      token: secret,
      headers: BOT,
      body: { query: "LB-1", limit: "1" },
    });
    expect(byRef.body.results).toHaveLength(1);
    expect(byRef.body.results[0]).toMatchObject({
      id: "logbook:decision",
      section: "LB-1 · decision · accepted",
    });
  });

  it("gives a long document's start and the part that matched, within 4000 characters", async () => {
    const { secret } = await newToken();
    const response = await request("POST", SEARCH, {
      token: secret,
      headers: BOT,
      body: { query: "return a broken laptop" },
    });
    expect(response.status).toBe(200);
    const [laptops] = response.body.results;
    expect(laptops.id).toBe("pages:laptops");
    expect(documents.laptops!.body.length).toBeGreaterThan(4000);
    expect(laptops.text.length).toBeLessThanOrEqual(4000);
    expect(laptops.text.startsWith("Which laptops the IT team orders.")).toBe(true);
    expect(laptops.text).toContain("Return a broken laptop to the IT desk within three weekdays.");
    expect(laptops.text).toContain("…");
    expect(laptops.text).not.toContain(HIGHLIGHT_START);
  });

  it("leaves out the documents of modules that are off", async () => {
    const { secret } = await newToken();
    const search = () =>
      request("POST", SEARCH, { token: secret, headers: BOT, body: { query: "meeting rooms" } });
    expect((await search()).body.results.map((result: { id: string }) => result.id)).toEqual([
      "logbook:decision",
    ]);
    await enableModule(db, "logbook", false);
    expect((await search()).body.results).toEqual([]);
  });

  it("reads only the sources a bot asks for", async () => {
    const { secret } = await newToken();
    const search = (body: Record<string, unknown>) =>
      request("POST", SEARCH, { token: secret, headers: BOT, body: { query: "LB-1 travel", ...body } });
    const ids = (response: { body: { results: { id: string }[] } }) =>
      response.body.results.map((result) => result.id).sort();
    expect(ids(await search({}))).toEqual(["logbook:decision", "pages:travel"]);
    expect(ids(await search({ sources: ["pages"] }))).toEqual(["pages:travel"]);
    expect(ids(await search({ sources: ["logbook", "pages"] }))).toEqual([
      "logbook:decision",
      "pages:travel",
    ]);
    expect(ids(await search({ sources: ["itkb"] }))).toEqual([]);
    const invalid = await search({ sources: ["Not a source"] });
    expect(invalid.status).toBe(422);
    expect((await search({ sources: [] })).status).toBe(422);
  });

  it("refuses requests without a working service token", async () => {
    const { id, secret } = await newToken();
    const person = await createUser("member", { email: "oauth@example.org" });
    const access = await issueCredential(db, {
      kind: "oauth_access",
      name: "Claude",
      userId: person.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const body = { query: "travel" };
    for (const token of [undefined, "hub_svc_unknown", access.secret, `${secret}x`]) {
      const refused = await request("POST", SEARCH, { token, headers: BOT, body });
      expect(refused.status).toBe(401);
      expect(refused.headers.get("www-authenticate")).toBe('Bearer realm="knowledge"');
      expect(refused.body.error.code).toBe("unauthorized");
    }
    // A signed-in person's session is not a service token.
    expect((await request("POST", SEARCH, { userId: admin.id, body })).status).toBe(401);
    // A service token is not an access token of an AI app.
    const mcp = await request("POST", "/mcp", {
      token: secret,
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      headers: { accept: "application/json, text/event-stream" },
    });
    expect(mcp.status).toBe(401);

    for (const query of [{ query: "" }, { query: "travel", limit: 21 }, {}]) {
      const invalid = await request("POST", SEARCH, { token: secret, headers: BOT, body: query });
      expect(invalid.status).toBe(422);
    }
    expect((await request("GET", SEARCH, { token: secret, headers: BOT })).status).toBe(404);
    expect((await request("POST", "/api/v1/knowledge/other", { token: secret, headers: BOT })).status).toBe(
      404,
    );

    await db
      .update(credentials)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(credentials.id, id));
    expect((await request("POST", SEARCH, { token: secret, headers: BOT, body })).status).toBe(401);
    await db.update(credentials).set({ expiresAt: null }).where(eq(credentials.id, id));
    expect((await request("POST", SEARCH, { token: secret, headers: BOT, body })).status).toBe(200);
    await request("DELETE", `/api/v1/agents/service-tokens/${id}`, { userId: admin.id });
    expect((await request("POST", SEARCH, { token: secret, headers: BOT, body })).status).toBe(401);
  });
});
