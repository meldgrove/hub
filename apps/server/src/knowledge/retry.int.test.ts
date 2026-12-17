import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDb } from "../db/client";
import { knowledgeDocuments, knowledgeQueue } from "../db/schema";
import { resetDatabase } from "../test/helpers";
import { processQueue } from "./indexer";
import { noteChanged, type KnowledgeSource, type SourceDocument } from "./source";

const db = getDb();
const signal = new AbortController().signal;
const page: SourceDocument = {
  type: "page",
  ref: null,
  title: "Test",
  path: "/",
  summary: "",
  body: "Test",
  status: null,
  date: null,
  metadata: {},
  readers: "everyone",
};

beforeEach(resetDatabase);
afterEach(() => vi.restoreAllMocks());

it("gets past a full round of failed documents, retries edits immediately and old versions later", async () => {
  const broken = Array.from({ length: 100 }, (_, i) => ({ source: "pages", key: String(i) }));
  await db.insert(knowledgeQueue).values(broken);
  await noteChanged(db, "pages", "good");
  let failing = true;
  const document = vi.fn<KnowledgeSource["document"]>(async (_db, key) => {
    if (failing && key !== "good") throw new Error("Cannot read page");
    return page;
  });
  const sources = new Map([["pages", { version: 1, document, keys: async () => [] }]]);
  expect(await processQueue(db, sources, signal)).toBe(1);
  expect(await db.select({ key: knowledgeDocuments.key }).from(knowledgeDocuments)).toEqual([
    { key: "good" },
  ]);
  expect(document).toHaveBeenCalledTimes(101);
  failing = false;
  await noteChanged(db, "pages", "1");
  expect(await processQueue(db, sources, signal)).toBe(1);
  expect(document).toHaveBeenCalledTimes(102);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
  expect(await processQueue(db, sources, signal)).toBe(99);
  expect(await db.select().from(knowledgeQueue)).toEqual([]);
});

it("keeps revoked readers out when storing a replacement fails", async () => {
  const source: KnowledgeSource = { version: 1, keys: async () => [], document: async () => page };
  const sources = new Map([["restricted", source]]);
  await noteChanged(db, "restricted", "item");
  await processQueue(db, sources, signal);
  await noteChanged(db, "restricted", "item", { narrowsAccess: true });
  source.document = async () => ({ ...page, title: "invalid\u0000text" });
  expect(await processQueue(db, sources, signal)).toBe(0);
  expect(await db.select().from(knowledgeQueue)).toHaveLength(1);
  expect((await db.select().from(knowledgeDocuments))[0]?.readers).toEqual([]);
});

it("leaves a lost database to the worker's outage retry", async () => {
  const error = new Error("Connection terminated unexpectedly");
  const source: KnowledgeSource = {
    version: 1,
    keys: async () => [],
    document: async () => {
      throw error;
    },
  };
  const sources = new Map([["outage", source]]);
  await noteChanged(db, "outage", "key");
  await expect(processQueue(db, sources, signal)).rejects.toBe(error);
  source.document = async () => page;
  expect(await processQueue(db, sources, signal)).toBe(1);
});
