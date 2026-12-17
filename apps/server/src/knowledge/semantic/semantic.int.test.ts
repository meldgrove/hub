import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { MAX_KNOWLEDGE_TEXT } from "@hub/shared/api/agents";
import { issueCredential } from "../../agents/credentials";
import { resetConfigForTests } from "../../config";
import { getSetting } from "../../core/settings";
import { getDb } from "../../db/client";
import { knowledgeDocuments, teams, userTeams } from "../../db/schema";
import { startFakeApp, type FakeApp } from "../../test/fake-app";
import { createUser, request, resetDatabase } from "../../test/helpers";
import { indexKnowledge, processQueue } from "../indexer";
import { personViewer, readableBy } from "../readers";
import { strongMatches } from "../search";
import { noteChanged, type KnowledgeSource, type SourceDocument } from "../source";
import { semanticMatches } from "./search";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

/*
 * Search by meaning with pgvector in the test database and a stand-in
 * for the embedding service: a word's vector is its concept, so "buche"
 * and "book", "meetingraum" and "meeting room" lie close, as with a
 * multilingual model. Other words land, weakly, on dimensions of their own.
 * Ported from Connector.
 */

const MODEL = "hub-test-concepts";
const OTHER_MODEL = "hub-test-concepts-2";
const CONCEPTS: Record<string, number> = {
  meeting: 0,
  room: 0,
  rooms: 0,
  meetingraum: 0,
  besprechungsraum: 0,
  book: 1,
  booking: 1,
  buche: 1,
  buchen: 1,
  reserve: 1,
  zoom: 2,
  video: 2,
  security: 3,
  vpn: 4,
  tunnel: 4,
};
const DIMENSIONS = 32;

function vectorOf(text: string): number[] {
  const vector = Array.from({ length: DIMENSIONS }, () => 0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const concept = CONCEPTS[word];
    if (concept !== undefined) vector[concept]! += 1;
    else vector[8 + ([...word].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 24)]! += 0.2;
  }
  return vector;
}

let embeddings: FakeApp;
let onEmbedding: (() => Promise<void>) | undefined;
let embeddingsDown = false;
let embeddingsDelayMs = 0;
const embedded = () =>
  embeddings.requests.flatMap((req) => (JSON.parse(req.body) as { input: string[] }).input).length;

const db = getDb();
const never = new AbortController().signal;

/** The pages of a stand-in source; `store` and `remove` change them as a module would. */
const pages = new Map<string, SourceDocument>();
const source: KnowledgeSource = {
  version: 1,
  document: async (_db, key) => pages.get(key) ?? null,
  keys: async () => [...pages.keys()],
};
const run = () => indexKnowledge(db, new Map([["pages", source]]), never);

type PageInput = {
  id: string;
  title: string;
  text: string;
  readers?: SourceDocument["readers"];
  collection?: string;
};

async function store(page: PageInput) {
  pages.set(page.id, {
    type: "page",
    ref: null,
    title: page.title,
    path: `/pages/${page.id}`,
    summary: "",
    body: page.text,
    status: null,
    date: null,
    metadata: {},
    readers: page.readers ?? "everyone",
    collection: page.collection ?? null,
  });
  await noteChanged(db, "pages", page.id);
}

async function remove(id: string) {
  pages.delete(id);
  await noteChanged(db, "pages", id);
}

async function documentId(key: string) {
  const [row] = await db
    .select({ id: knowledgeDocuments.id })
    .from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.key, key));
  return row!.id;
}

/** How many passages of a document have vectors. */
async function passagesOf(id: string) {
  const { rows } = await db.execute<{ count: number }>(
    sql`select count(*)::int as count from knowledge_passages where document_id = ${id}`,
  );
  return rows[0]!.count;
}

const dropTable = () => db.execute(sql`drop table if exists knowledge_passages`);

function useSemantic(model = MODEL) {
  process.env.EMBEDDINGS_URL = `${embeddings.url}/v1`;
  process.env.EMBEDDINGS_MODEL = model;
  resetConfigForTests();
}

function off() {
  delete process.env.EMBEDDINGS_URL;
  delete process.env.EMBEDDINGS_MODEL;
  delete process.env.EMBEDDINGS_MIN_SCORE;
  resetConfigForTests();
}

const BOOKING: PageInput = {
  id: "book-meeting-room",
  title: "Book a meeting room",
  text: "Open Google Calendar.\n\nAdd the room as a guest of the event.",
};
const ZOOM: PageInput = {
  id: "zoom-security",
  title: "Zoom security",
  text: Array.from(
    { length: 6 },
    (_, n) =>
      `Part ${n}. Turn on the waiting room before a video call. ${"Keep the link to the call private. ".repeat(25)}`,
  ).join("\n\n"),
};
const QUESTION = "wie buche ich einen meetingraum";

let member: string;

async function search(query: string, userId = member) {
  const response = await request("GET", `/api/v1/search?q=${encodeURIComponent(query)}&limit=5`, {
    userId,
  });
  expect(response.status).toBe(200);
  return response.body as { items: { id: string; snippet: string }[]; semantic: boolean };
}
const idsOf = (body: { items: { id: string }[] }) => body.items.map((item) => item.id);

beforeAll(async () => {
  embeddings = await startFakeApp(async (req) => {
    if (embeddingsDown) return { status: 503, json: { error: "down" } };
    const { input } = JSON.parse(req.body) as { input: string[] };
    if (input.length === 16) await onEmbedding?.();
    return {
      json: { data: input.map((text, index) => ({ index, embedding: vectorOf(text) })) },
      delayMs: embeddingsDelayMs,
    };
  });
});

afterAll(async () => {
  await dropTable();
  off();
  await embeddings.close();
});

beforeEach(async () => {
  await resetDatabase();
  await dropTable();
  pages.clear();
  onEmbedding = undefined;
  embeddingsDown = false;
  embeddingsDelayMs = 0;
  embeddings.requests.length = 0;
  useSemantic();
  member = (await createUser("member")).id;
});

describe("search by meaning", () => {
  it("indexes a new text between embedding rounds during a rebuild", async () => {
    for (let i = 0; i < 32; i++) await store({ ...BOOKING, id: String(i) });
    const counts: number[] = [];
    onEmbedding = async () => {
      counts.push((await db.select({ id: knowledgeDocuments.id }).from(knowledgeDocuments)).length);
      if (counts.length === 1) await store({ ...BOOKING, id: "new" });
    };
    await run();
    expect(counts.slice(0, 2)).toEqual([32, 33]);
    expect(await passagesOf(await documentId("new"))).toBe(1);
  });

  it("finds a page by meaning that keyword search misses, by the passage that matches", async () => {
    await store(BOOKING);
    await store(ZOOM);

    // Before the worker embedded the pages: keywords only, which know no German words for them.
    await processQueue(db, new Map([["pages", source]]), never);
    expect(idsOf(await search(QUESTION))).toEqual([]);

    await run();
    const found = await search(QUESTION);
    expect(found.semantic).toBe(true);
    expect(found.items[0]?.id).toBe("pages:book-meeting-room");
    expect(found.items[0]).toMatchObject({ match: "meaning" });
    expect(found.items[0]?.snippet).toBe("Open Google Calendar. Add the room as a guest of the event.");
    // Each page once, however many of its passages are near.
    expect(new Set(idsOf(found)).size).toBe(found.items.length);

    // Keyword results still count, and come first when both ways agree.
    expect(idsOf(await search("zoom"))[0]).toBe("pages:zoom-security");
    expect((await search("zoom")).items[0]).toMatchObject({ match: "both" });

    // A word left out (or a quoted phrase) asks for exactly that: nothing merely near in meaning.
    const exactly = await search(`${QUESTION} -calendar`);
    expect(exactly.semantic).toBe(false);
    expect(idsOf(exactly)).toEqual([]);

    // Changed since the worker embedded it: not found by its old meaning until embedded again.
    await store({ ...BOOKING, text: "Ask the office team." });
    await processQueue(db, new Map([["pages", source]]), never);
    expect(idsOf(await search(QUESTION))).not.toContain("pages:book-meeting-room");
  });

  it("limits the nearest passages only after applying the member's filters", async () => {
    // These closer matches exceed the passage limit for a single result.
    for (let i = 0; i < 24; i++) {
      await store({ id: `near-${i}`, title: "Buche Meetingraum", text: "Buche Meetingraum" });
    }
    await store({ ...BOOKING, collection: "office" });
    const team = crypto.randomUUID();
    const page = pages.get(BOOKING.id)!;
    page.type = "guide";
    page.date = new Date("2026-03-29T04:00:00Z");
    page.search = { teamId: team, supersededBy: null };
    await run();
    const ask = async (filters: string) => {
      const response = await request(
        "GET",
        `/api/v1/search?q=${encodeURIComponent(QUESTION)}&limit=1&${filters}`,
        { userId: member },
      );
      expect(response.status).toBe(200);
      return response.body.items;
    };
    expect(await ask("source=office")).toEqual([]);
    for (const filter of ["type=guide", "from=2026-03-29", "to=2026-03-29", `team=${team}`]) {
      expect(await ask(filter)).toMatchObject([{ id: "pages:book-meeting-room", match: "meaning" }]);
    }
    expect(await ask("from=2026-03-30")).toEqual([]);
  });

  it("gives bots the passage that matched by meaning, deep in a long page", async () => {
    // Every paragraph starts alike: the hit's short snippet is only that start.
    const intro = "Background that answers nothing here. ".repeat(10);
    const paragraphs = Array.from({ length: 12 }, (_, n) => `${intro}This is part ${n} of the handbook.`);
    paragraphs[11] = `${intro}Reserve a meeting room in the calendar: book the room as a guest.`;
    await store({ id: "handbook", title: "Office handbook", text: paragraphs.join("\n\n") });
    await run();
    const { secret } = await issueCredential(db, {
      kind: "service",
      name: "Crew",
      userId: null,
      expiresAt: null,
    });
    const response = await request("POST", "/api/v1/knowledge/search", {
      token: secret,
      body: { query: QUESTION },
    });
    expect(response.status).toBe(200);
    const [handbook] = response.body.results as { id: string; text: string }[];
    expect(handbook?.id).toBe("pages:handbook");
    expect(paragraphs.join("\n\n").length).toBeGreaterThan(MAX_KNOWLEDGE_TEXT);
    expect(handbook!.text.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_TEXT);
    expect(handbook!.text.startsWith(`${intro}This is part 0`)).toBe(true);
    expect(handbook!.text).toContain("Reserve a meeting room in the calendar: book the room as a guest.");

    // A bot that asks for other sources gets nothing by meaning from this one.
    const elsewhere = await request("POST", "/api/v1/knowledge/search", {
      token: secret,
      body: { query: QUESTION, sources: ["itkb"] },
    });
    expect(elsewhere.body.results).toEqual([]);
    const here = await request("POST", "/api/v1/knowledge/search", {
      token: secret,
      body: { query: QUESTION, sources: ["itkb", "pages"] },
    });
    expect(here.body.results[0]?.id).toBe("pages:handbook");
  });

  it("finds by meaning only in the collections a bot asks for", async () => {
    await store({ ...BOOKING, collection: "office" });
    await store({ id: "rooms", title: "Rooms", text: "Book a meeting room in the calendar." });
    await run();
    const { secret } = await issueCredential(db, {
      kind: "service",
      name: "Crew",
      userId: null,
      expiresAt: null,
    });
    const ask = async (sources?: string[]) => {
      const response = await request("POST", "/api/v1/knowledge/search", {
        token: secret,
        body: { query: QUESTION, ...(sources ? { sources } : {}) },
      });
      expect(response.status).toBe(200);
      return (response.body.results as { id: string; source: string }[]).map(
        (result) => `${result.id} (${result.source})`,
      );
    };
    // The words of the question are in neither page: only search by meaning finds them.
    expect(await ask()).toEqual(
      expect.arrayContaining(["pages:book-meeting-room (office)", "pages:rooms (pages)"]),
    );
    expect(await ask(["office"])).toEqual(["pages:book-meeting-room (office)"]);
    expect(await ask(["other"])).toEqual([]);
    expect(await ask(["pages"])).toEqual(
      expect.arrayContaining(["pages:book-meeting-room (office)", "pages:rooms (pages)"]),
    );
  });

  it("keeps the vectors in step: changed, unchanged and removed documents", async () => {
    await store(ZOOM);
    await store(BOOKING);
    await run();
    const zoom = await documentId(ZOOM.id);
    const booking = await documentId(BOOKING.id);
    expect(await passagesOf(zoom)).toBeGreaterThan(2);
    expect(await passagesOf(booking)).toBe(1);

    // Queued again unchanged: nothing is embedded again.
    const before = embedded();
    await store(BOOKING);
    await run();
    expect(embedded()).toBe(before);
    const [done] = await db
      .select({
        done: sql<boolean>`${knowledgeDocuments.vectorsUpdatedAt} = ${knowledgeDocuments.updatedAt}`,
      })
      .from(knowledgeDocuments)
      .where(eq(knowledgeDocuments.id, booking));
    expect(done?.done).toBe(true);

    // Shorter now: the passages it lost are gone.
    await store({ ...ZOOM, text: "Turn on the waiting room." });
    await run();
    expect(await passagesOf(zoom)).toBe(1);

    // Removed: its vectors go with it, in the same transaction.
    await remove(BOOKING.id);
    await processQueue(db, new Map([["pages", source]]), never);
    expect(await passagesOf(booking)).toBe(0);

    // A source no longer in the code takes its documents' vectors along.
    await indexKnowledge(db, new Map(), never);
    expect(await passagesOf(zoom)).toBe(0);
  });

  it("searches by words alone while the embedding service is down or the vectors are missing", async () => {
    await store(ZOOM);

    embeddingsDown = true;
    await run();
    const [due] = await db
      .select({
        done: sql<boolean>`${knowledgeDocuments.vectorsUpdatedAt} is not distinct from ${knowledgeDocuments.updatedAt}`,
      })
      .from(knowledgeDocuments);
    expect(due?.done).toBe(false);
    expect(idsOf(await search("zoom"))).toEqual(["pages:zoom-security"]);
    expect((await search("zoom")).items[0]).toMatchObject({ match: "words" });

    onEmbedding = undefined;
    embeddingsDown = false;
    await run();
    const [after] = await db
      .select({
        done: sql<boolean>`${knowledgeDocuments.vectorsUpdatedAt} = ${knowledgeDocuments.updatedAt}`,
      })
      .from(knowledgeDocuments);
    expect(after?.done).toBe(true);

    // The table is gone (dropped by hand): words alone, and the next run makes it again.
    await dropTable();
    expect(idsOf(await search("zoom"))).toEqual(["pages:zoom-security"]);
    await run();
    expect(await passagesOf(await documentId(ZOOM.id))).toBeGreaterThan(0);
    expect((await search(QUESTION)).items.length).toBeGreaterThan(0);

    // Slow: the embedding service answers after 5 seconds are up; the keyword results still come.
    embeddingsDelayMs = 6_000;
    const started = Date.now();
    expect(idsOf(await search("zoom"))).toEqual(["pages:zoom-security"]);
    expect(Date.now() - started).toBeLessThan(5_900);
  });

  it("starts over with a new model, and goes on after a pause", async () => {
    await store(BOOKING);
    await run();
    const booking = await documentId(BOOKING.id);
    expect(await getSetting(db, "semantic")).toEqual({ table: "knowledge_passages", model: MODEL, size: 32 });

    // A new model: a new table, every document embedded again. Until then nothing by meaning.
    useSemantic(OTHER_MODEL);
    expect((await search(QUESTION)).items).toEqual([]);
    const before = embedded();
    await run();
    expect(embedded()).toBeGreaterThan(before);
    expect(await getSetting(db, "semantic")).toMatchObject({ model: OTHER_MODEL });
    expect(await passagesOf(booking)).toBe(1);
    expect(idsOf(await search(QUESTION))).toEqual(["pages:book-meeting-room"]);

    // The vectors of an older version (the setting names no table): made again.
    await db.execute(
      sql`update settings set value = '{"collection": "hub_old", "model": "hub-test-concepts-2", "size": 32}' where key = 'semantic'`,
    );
    const again = embedded();
    await run();
    expect(embedded()).toBeGreaterThan(again);
    expect(await getSetting(db, "semantic")).toMatchObject({ table: "knowledge_passages" });

    // Off for a while (a deploy without the settings): nothing changes, a
    // removed document still takes its vectors along, and on again it goes
    // on without embedding anything again.
    await store(ZOOM);
    await run();
    const zoom = await documentId(ZOOM.id);
    off();
    await remove(BOOKING.id);
    await run();
    expect(await passagesOf(booking)).toBe(0);
    const unchanged = embedded();
    useSemantic(OTHER_MODEL);
    await run();
    expect(embedded()).toBe(unchanged);
    expect(await passagesOf(zoom)).toBeGreaterThan(0);
  });
  it("finds by meaning only what the person may read, and follows changes of readers", async () => {
    const [team] = await db.insert(teams).values({ directoryId: "/office", name: "Office" }).returning();
    const insider = (await createUser("member")).id;
    await db.insert(userTeams).values({ userId: insider, teamId: team!.id });
    await store({ ...BOOKING, readers: { teams: [team!.id], people: [] } });
    await run();
    const booking = await documentId(BOOKING.id);
    expect(idsOf(await search(QUESTION, insider))).toContain("pages:book-meeting-room");
    expect(idsOf(await search(QUESTION))).not.toContain("pages:book-meeting-room");
    // The vector query itself leaves it out for others, so their nearest results are theirs to read.
    const nearest = async (keys: string[]) =>
      (await semanticMatches(db, QUESTION, 5, readableBy({ keys }, knowledgeDocuments.readers), never)).map(
        (match) => match.documentId,
      );
    expect(await nearest(["everyone"])).not.toContain(booking);
    expect(await nearest(["everyone", `team:${team!.id}`])).toContain(booking);

    // For everyone now: the same vectors, nothing embedded again.
    const before = embedded();
    await store(BOOKING);
    await run();
    expect(embedded()).toBe(before);
    expect(idsOf(await search(QUESTION))).toContain("pages:book-meeting-room");
  });

  it("takes for meeting prep only what both words and meaning find", async () => {
    process.env.EMBEDDINGS_MIN_SCORE = "0.6";
    resetConfigForTests();
    await store(BOOKING);
    // Near in meaning, but shares no word with the meeting.
    await store({
      id: "reserve",
      title: "Besprechungsraum reservieren",
      text: "Reserve a besprechungsraum at the desk.",
    });
    // Shares a word, but is about something else.
    await store({ id: "vpn", title: "VPN tunnel", text: "Connect through the VPN tunnel from home." });
    await run();
    const meeting = { title: "Weekly sync", body: "Book the meeting room for the VPN workshop." };
    const found = await strongMatches(
      db,
      await personViewer(db, member),
      meeting,
      {
        pages: { sources: ["pages"], types: null },
        byTitle: { sources: ["pages"], types: null, titleOnly: true },
      },
      3,
      never,
    );
    expect(found.pages.map((hit) => hit.title)).toEqual(["Book a meeting room"]);
    expect(found.byTitle).toEqual([]);
  });
});
