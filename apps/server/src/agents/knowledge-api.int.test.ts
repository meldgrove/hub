import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { HIGHLIGHT_START } from "@hub/shared/api/search";
import { enableModule } from "../core/modules";
import { getDb } from "../db/client";
import { auditLog, credentials, teams } from "../db/schema";
import { indexKnowledge } from "../knowledge/indexer";
import type { KnowledgeSource, SourceDocument } from "../knowledge/source";
import { handbookModule } from "../modules/handbook";
import { createPage, createSpace } from "../test/handbook";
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
    readers: "everyone",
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
    readers: "everyone",
  },
};

/** For the HR team only. */
let hrTeam: string;
documents.salaries = {
  type: "page",
  ref: "PG-3",
  title: "Salary bands",
  path: "/pages/salaries",
  summary: "The salary bands of every role.",
  body: "Bands are reviewed every January.",
  status: null,
  date: null,
  metadata: {},
  get readers() {
    return { teams: [hrTeam], people: [] };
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
    readers: "everyone",
  }),
};

let admin: { id: string };
let member: { id: string };

beforeEach(async () => {
  await resetDatabase();
  admin = await createUser("superadmin", { name: "Ada Admin", email: "ada@example.org" });
  member = await createUser("member", { name: "Max Member", email: "max@example.org" });
  hrTeam = (await db.insert(teams).values({ directoryId: "/hr", name: "HR" }).returning())[0]!.id;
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
  it("are created, listed and revoked by superadmins only, and stored as hashes", async () => {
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

  it("read what the teams an admin adds read too", async () => {
    const [finance] = await db.insert(teams).values({ directoryId: "/finance", name: "Finance" }).returning();
    const [gone] = await db
      .insert(teams)
      .values({ directoryId: "/old", name: "Old", isActive: false })
      .returning();
    const created = await newToken({ name: "HR bot", teamIds: [hrTeam] });
    expect(created).toMatchObject({ teams: [{ id: hrTeam, name: "HR" }] });
    const search = async () =>
      (
        await request("POST", SEARCH, {
          token: created.secret,
          headers: BOT,
          body: { query: "salary bands" },
        })
      ).body.results.map((result: { id: string }) => result.id);
    expect(await search()).toEqual(["pages:salaries"]);

    const path = `/api/v1/agents/service-tokens/${created.id}/teams`;
    expect((await request("PUT", path, { userId: member.id, body: { teamIds: [] } })).status).toBe(403);
    // Unknown or inactive teams are refused; nothing changes.
    for (const teamIds of [[gone!.id], [admin.id], ["not an id"]]) {
      const refused = await request("PUT", path, { userId: admin.id, body: { teamIds } });
      expect(refused.status).toBe(422);
      expect(Object.keys(refused.body.error.fields)).toEqual([expect.stringMatching(/^teamIds/)]);
    }
    expect(await search()).toEqual(["pages:salaries"]);

    const changed = await request("PUT", path, {
      userId: admin.id,
      body: { teamIds: [finance!.id, hrTeam] },
    });
    expect(changed.status).toBe(200);
    expect(changed.body.teams.map((team: { name: string }) => team.name)).toEqual(["Finance", "HR"]);
    const removed = await request("PUT", path, { userId: admin.id, body: { teamIds: [] } });
    expect(removed.body.teams).toEqual([]);
    expect(await search()).toEqual([]);

    // A team that is gone at the provider no longer counts, though it stays on the token.
    await request("PUT", path, { userId: admin.id, body: { teamIds: [hrTeam] } });
    await db.update(teams).set({ isActive: false });
    expect(await search()).toEqual([]);
    const list = await request("GET", "/api/v1/agents/service-tokens", { userId: admin.id });
    expect(list.body.items[0].teams).toEqual([{ id: hrTeam, name: "HR" }]);
    await db.update(teams).set({ isActive: true }).where(eq(teams.id, finance!.id));
    expect((await request("GET", "/api/v1/agents/service-tokens", { userId: admin.id })).body.teams).toEqual([
      { id: finance!.id, name: "Finance" },
    ]);

    expect(
      (
        await request("PUT", `/api/v1/agents/service-tokens/${admin.id}/teams`, {
          userId: admin.id,
          body: { teamIds: [] },
        })
      ).status,
    ).toBe(404);
    const summaries = (await db.select().from(auditLog)).map((entry) => entry.summary);
    expect(summaries).toEqual(
      expect.arrayContaining([
        "Created the service token “HR bot” with the teams “HR”",
        "Set the teams of the service token “HR bot” to “Finance”, “HR”",
        "Removed every team from the service token “HR bot”",
      ]),
    );
  });
});

describe("the knowledge API", () => {
  it("reads only what every member may read without teams", async () => {
    const { secret } = await newToken();
    const response = await request("POST", SEARCH, {
      token: secret,
      headers: BOT,
      body: { query: "salary bands" },
    });
    expect(response.body.results).toEqual([]);
  });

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
    // No module and no collection of that name: nothing.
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

describe("collections", () => {
  /** The index with the Handbook's pages beside the stand-in sources. */
  const index = () =>
    indexKnowledge(
      db,
      new Map([
        ["pages", pages],
        ["logbook", logbook],
        ["handbook", handbookModule.knowledge!],
      ]),
      new AbortController().signal,
    );
  const name = (slug: string, collection: string | null) =>
    request("PUT", `/api/v1/handbook/spaces/${slug}/collection`, {
      userId: admin.id,
      body: { collection },
    });
  type Result = { id: string; title: string; url: string; source: string; section: string | null };
  const results = async (secret: string, body: Record<string, unknown>) => {
    const response = await request("POST", SEARCH, { token: secret, headers: BOT, body });
    expect(response.status).toBe(200);
    return (response.body.results as Result[]).map((result) => `${result.title} (${result.source})`).sort();
  };

  it("find the pages of the spaces named for bots, as before the IT knowledge base's pages", async () => {
    const [itTeam] = await db.insert(teams).values({ directoryId: "/it", name: "IT" }).returning();
    // The IT knowledge base for staff, and its pages only for IT, in two spaces from one name.
    const staff = await createSpace({ slug: "it", name: "IT knowledge base" });
    const operations = await createSpace({ slug: "it-ops", name: "IT operations", teams: [itTeam!.id] });
    const office = await createSpace({ slug: "office", name: "Office" });
    await createPage(staff, { title: "VPN", body: "Connect to the office network with the VPN client." });
    await createPage(staff, {
      title: "Old VPN",
      markdown: "---\ntitle: Old VPN\nstatus: deprecated\n---\n\nThe old VPN client stops in March.\n",
    });
    await createPage(operations, { title: "VPN gateway", body: "Restart the VPN gateway after updates." });
    await createPage(office, { title: "Visitors", body: "Visitors get a VPN guest pass at the front desk." });
    expect((await name("it", "itkb")).status).toBe(200);
    expect((await name("it-ops", "itkb")).status).toBe(200);
    await index();

    const crew = await newToken({ name: "Crew" });
    const itBot = await newToken({ name: "IT bot", teamIds: [itTeam!.id] });
    const itkb = { query: "vpn", sources: ["itkb"] };
    // Only the named spaces' pages, and only those the token reads: everyone's, and its teams'.
    expect(await results(crew.secret, itkb)).toEqual(["Old VPN (itkb)", "VPN (itkb)"]);
    expect(await results(itBot.secret, itkb)).toEqual(["Old VPN (itkb)", "VPN (itkb)", "VPN gateway (itkb)"]);
    const response = await request("POST", SEARCH, {
      token: crew.secret,
      headers: BOT,
      body: { query: "old vpn client", sources: ["itkb"], limit: 1 },
    });
    expect(response.body.results).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^handbook:/),
        url: "http://localhost:3000/handbook/it/old-vpn",
        section: "page · deprecated",
        source: "itkb",
        text: expect.stringContaining("The old VPN client stops in March."),
      }),
    ]);

    // The module's ID still finds every page the token reads, each named by its collection if it has one.
    expect(await results(crew.secret, { query: "vpn", sources: ["handbook"] })).toEqual([
      "Old VPN (itkb)",
      "VPN (itkb)",
      "Visitors (handbook)",
    ]);
    expect(await results(crew.secret, { query: "vpn", sources: ["itkb", "pages"] })).toEqual([
      "Old VPN (itkb)",
      "VPN (itkb)",
    ]);
    expect(await results(crew.secret, { query: "vpn" })).toEqual([
      "Old VPN (itkb)",
      "VPN (itkb)",
      "Visitors (handbook)",
    ]);

    // A new name moves the space's pages with the next run of the index.
    expect((await name("it", "it-help")).status).toBe(200);
    expect(await results(crew.secret, itkb)).toHaveLength(2);
    await index();
    expect(await results(crew.secret, itkb)).toEqual([]);
    expect(await results(crew.secret, { query: "vpn", sources: ["it-help"] })).toEqual([
      "Old VPN (it-help)",
      "VPN (it-help)",
    ]);
    expect(await results(itBot.secret, itkb)).toEqual(["VPN gateway (itkb)"]);

    // Without a name, they are the Handbook's again.
    expect((await name("it", null)).status).toBe(200);
    await index();
    expect(await results(crew.secret, { query: "vpn", sources: ["it-help"] })).toEqual([]);
    expect(await results(crew.secret, { query: "vpn", sources: ["handbook"] })).toEqual([
      "Old VPN (handbook)",
      "VPN (handbook)",
      "Visitors (handbook)",
    ]);

    // The Handbook off: its collections go with it.
    await enableModule(db, "handbook", false);
    expect(await results(itBot.secret, itkb)).toEqual([]);
  });
});
