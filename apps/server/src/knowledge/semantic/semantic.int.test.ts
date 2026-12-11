import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { MAX_KNOWLEDGE_TEXT } from "@hub/shared/api/agents";
import { issueCredential } from "../../agents/credentials";
import { config, resetConfigForTests } from "../../config";
import { getSetting, putSetting } from "../../core/settings";
import { getDb } from "../../db/client";
import { knowledgeDocuments, knowledgeVectorRemovals, teams, userTeams } from "../../db/schema";
import { startFakeApp, type FakeApp } from "../../test/fake-app";
import { TEST_QDRANT_URL } from "../../test/env";
import { createUser, request, resetDatabase } from "../../test/helpers";
import { indexKnowledge, processQueue } from "../indexer";
import { noteChanged, type KnowledgeSource, type SourceDocument } from "../source";
import { collectionExists, collectionName, countPoints, upsertPoints } from "./qdrant";
import { semanticMatches } from "./search";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

/*
 * Search by meaning with a real Qdrant (compose.dev.yaml) and a stand-in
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
const semantic = () => config().semantic!;

type PageInput = { id: string; title: string; text: string; readers?: SourceDocument["readers"] };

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

const pointsOf = (id: string, model = MODEL) =>
  countPoints(
    semantic(),
    collectionName(model),
    { must: [{ key: "document_id", match: { value: id } }] },
    never,
  );

async function dropCollections() {
  for (const model of [MODEL, OTHER_MODEL]) {
    await fetch(`${TEST_QDRANT_URL}/collections/${collectionName(model)}`, { method: "DELETE" });
  }
}

function useSemantic(model = MODEL) {
  process.env.QDRANT_URL = TEST_QDRANT_URL;
  process.env.EMBEDDINGS_URL = `${embeddings.url}/v1`;
  process.env.EMBEDDINGS_MODEL = model;
  resetConfigForTests();
}

function off() {
  delete process.env.QDRANT_URL;
  delete process.env.EMBEDDINGS_URL;
  delete process.env.EMBEDDINGS_MODEL;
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
  embeddings = await startFakeApp((req) => {
    if (embeddingsDown) return { status: 503, json: { error: "down" } };
    const { input } = JSON.parse(req.body) as { input: string[] };
    return {
      json: { data: input.map((text, index) => ({ index, embedding: vectorOf(text) })) },
      delayMs: embeddingsDelayMs,
    };
  });
});

afterAll(async () => {
  await dropCollections();
  off();
  await embeddings.close();
});

beforeEach(async () => {
  await resetDatabase();
  await dropCollections();
  pages.clear();
  embeddingsDown = false;
  embeddingsDelayMs = 0;
  embeddings.requests.length = 0;
  useSemantic();
  member = (await createUser("member")).id;
});

describe("search by meaning", () => {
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
    expect(found.items[0]?.snippet).toBe("Open Google Calendar. Add the room as a guest of the event.");
    // Each page once, however many of its passages are near.
    expect(new Set(idsOf(found)).size).toBe(found.items.length);

    // Keyword results still count, and come first when both ways agree.
    expect(idsOf(await search("zoom"))[0]).toBe("pages:zoom-security");

    // A word left out (or a quoted phrase) asks for exactly that: nothing merely near in meaning.
    const exactly = await search(`${QUESTION} -calendar`);
    expect(exactly.semantic).toBe(false);
    expect(idsOf(exactly)).toEqual([]);

    // Changed since the worker embedded it: not found by its old meaning until embedded again.
    await store({ ...BOOKING, text: "Ask the office team." });
    await processQueue(db, new Map([["pages", source]]), never);
    expect(idsOf(await search(QUESTION))).not.toContain("pages:book-meeting-room");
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

  it("keeps Qdrant in step: changed, unchanged and removed documents", async () => {
    await store(ZOOM);
    await store(BOOKING);
    await run();
    const zoom = await documentId(ZOOM.id);
    const booking = await documentId(BOOKING.id);
    expect(await pointsOf(zoom)).toBeGreaterThan(2);
    expect(await pointsOf(booking)).toBe(1);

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
    expect(await pointsOf(zoom)).toBe(1);

    // Removed: its vectors follow.
    await remove(BOOKING.id);
    await run();
    expect(await pointsOf(booking)).toBe(0);
    expect(await db.select().from(knowledgeVectorRemovals)).toHaveLength(0);

    // A source no longer in the code takes its documents' vectors along.
    await indexKnowledge(db, new Map(), never);
    expect(await pointsOf(zoom)).toBe(0);
  });

  it("searches by words alone while the embedding service or Qdrant is down", async () => {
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

    embeddingsDown = false;
    await run();
    const [after] = await db
      .select({
        done: sql<boolean>`${knowledgeDocuments.vectorsUpdatedAt} = ${knowledgeDocuments.updatedAt}`,
      })
      .from(knowledgeDocuments);
    expect(after?.done).toBe(true);

    process.env.QDRANT_URL = "http://127.0.0.1:9";
    resetConfigForTests();
    expect(idsOf(await search("zoom"))).toEqual(["pages:zoom-security"]);

    // Slow: the embedding service answers after 5 seconds are up; the keyword results still come.
    useSemantic();
    embeddingsDelayMs = 6_000;
    const started = Date.now();
    expect(idsOf(await search("zoom"))).toEqual(["pages:zoom-security"]);
    expect(Date.now() - started).toBeLessThan(5_900);
  });

  it("starts over with a new model or a lost collection, and goes on after a pause", async () => {
    await store(BOOKING);
    await run();
    const booking = await documentId(BOOKING.id);
    expect(await getSetting(db, "semantic")).toMatchObject({ collection: collectionName(MODEL), size: 32 });

    // A new model: a new collection, the old one removed, every document embedded again.
    useSemantic(OTHER_MODEL);
    await run();
    expect(await collectionExists(semantic(), collectionName(MODEL), never)).toBe(false);
    expect(await pointsOf(booking, OTHER_MODEL)).toBe(1);

    // Qdrant lost the collection: made again, documents embedded again.
    await fetch(`${TEST_QDRANT_URL}/collections/${collectionName(OTHER_MODEL)}`, { method: "DELETE" });
    await run();
    expect(await pointsOf(booking, OTHER_MODEL)).toBe(1);

    // Off for a while (a deploy without the settings): the removals wait,
    // and on again it goes on without embedding anything again.
    await store(ZOOM);
    await run();
    const zoom = await documentId(ZOOM.id);
    off();
    await remove(BOOKING.id);
    await run();
    expect(await getSetting(db, "semantic")).toMatchObject({ offSince: expect.any(String) });
    expect(await db.select().from(knowledgeVectorRemovals)).toHaveLength(1);
    const before = embedded();
    useSemantic(OTHER_MODEL);
    await run();
    expect(embedded()).toBe(before);
    expect(await pointsOf(booking, OTHER_MODEL)).toBe(0);
    expect(await pointsOf(zoom, OTHER_MODEL)).toBeGreaterThan(0);
    expect(await getSetting(db, "semantic")).not.toHaveProperty("offSince");

    // Off for longer than 30 days: the collection is forgotten, removals need not wait.
    off();
    await run();
    const stored = await getSetting(db, "semantic");
    await putSetting(db, "semantic", { ...stored, offSince: "2026-01-01T00:00:00.000Z" });
    await remove(ZOOM.id);
    await run();
    expect(await getSetting(db, "semantic")).toBeUndefined();
    expect(await db.select().from(knowledgeVectorRemovals)).toHaveLength(0);

    // Never set up: removals do not pile up.
    await store(BOOKING);
    await run();
    await remove(BOOKING.id);
    await run();
    expect(await db.select().from(knowledgeVectorRemovals)).toHaveLength(0);
  });

  it("finds by meaning only what the person may read, and follows changes of readers", async () => {
    const [team] = await db.insert(teams).values({ directoryId: "/office", name: "Office" }).returning();
    const insider = (await createUser("member")).id;
    await db.insert(userTeams).values({ userId: insider, teamId: team!.id });
    await store({ ...BOOKING, readers: { teams: [team!.id], people: [] } });
    await run();
    const booking = await documentId(BOOKING.id);
    expect(await payloadsOf(booking)).toEqual([{ readers: [`team:${team!.id}`] }]);
    expect(idsOf(await search(QUESTION, insider))).toContain("pages:book-meeting-room");
    expect(idsOf(await search(QUESTION))).not.toContain("pages:book-meeting-room");
    // Qdrant itself leaves it out for others, so their nearest results are theirs to read.
    const nearest = async (readers: string[]) =>
      (await semanticMatches(QUESTION, 5, { hidden: [], only: null, readers }, never)).map(
        (match) => match.documentId,
      );
    expect(await nearest(["everyone"])).not.toContain(booking);
    expect(await nearest(["everyone", `team:${team!.id}`])).toContain(booking);

    // For everyone now: its points are written again with the new readers.
    await store(BOOKING);
    await run();
    expect(await payloadsOf(booking)).toEqual([{ readers: ["everyone"] }]);
    expect(idsOf(await search(QUESTION))).toContain("pages:book-meeting-room");
  });

  it("gives points from before readers existed everyone as readers, once", async () => {
    await store(BOOKING);
    await run();
    const booking = await documentId(BOOKING.id);
    // As an older Hub wrote them: no readers in the payload, none in the settings.
    const stored = await getSetting(db, "semantic");
    await putSetting(db, "semantic", { ...stored, readers: undefined });
    await upsertPoints(
      semantic(),
      collectionName(MODEL),
      [
        {
          id: (await pointIds(booking))[0]!,
          vector: vectorOf("Book a meeting room"),
          payload: { document_id: booking, source: "pages", passage: 0 } as never,
        },
      ],
      never,
    );
    expect(await payloadsOf(booking)).toEqual([{}]);
    const before = embedded();
    await run();
    expect(embedded()).toBe(before);
    expect(await payloadsOf(booking)).toEqual([{ readers: ["everyone"] }]);
    expect(await getSetting(db, "semantic")).toMatchObject({ readers: true });
    expect(idsOf(await search(QUESTION))).toContain("pages:book-meeting-room");
  });
});

/** The points of a document as Qdrant has them: their readers, if any. */
async function scrollPoints(documentId: string) {
  const response = await fetch(`${TEST_QDRANT_URL}/collections/${collectionName(MODEL)}/points/scroll`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filter: { must: [{ key: "document_id", match: { value: documentId } }] },
      with_payload: ["readers"],
      limit: 100,
    }),
  });
  const body = (await response.json()) as {
    result: { points: { id: string; payload: Record<string, unknown> }[] };
  };
  return body.result.points;
}
const payloadsOf = async (documentId: string) =>
  (await scrollPoints(documentId)).map((point) => point.payload);
const pointIds = async (documentId: string) => (await scrollPoints(documentId)).map((point) => point.id);
