import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { DEFAULT_PERIODS, noteInputSchema, type NoteInput } from "@hub/shared/api/logbook";
import { HIGHLIGHT_END, HIGHLIGHT_START } from "@hub/shared/api/search";
import { proposalDraftSchema } from "@hub/shared/api/proposals";
import { enableModule } from "../core/modules";
import { getSetting } from "../core/settings";
import { getDb } from "../db/client";
import { knowledgeDocuments, knowledgeQueue, teams, userTeams } from "../db/schema";
import { createNote, editNote } from "../modules/logbook/entries";
import { logbookKnowledge } from "../modules/logbook/knowledge";
import { saveDraft } from "../modules/logbook/process";
import { putProcessSettings } from "../modules/logbook/settings";
import { createUser, request, resetDatabase } from "../test/helpers";
import { indexKnowledge } from "./indexer";
import { getDocument, searchKnowledge } from "./search";
import { noteChanged, type KnowledgeSource, type SourceDocument } from "./source";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

const db = getDb();
const never = new AbortController().signal;
const sources = (extra: Record<string, KnowledgeSource> = {}) =>
  new Map<string, KnowledgeSource>([["logbook", logbookKnowledge], ...Object.entries(extra)]);
const index = (extra: Record<string, KnowledgeSource> = {}) => indexKnowledge(db, sources(extra), never);
const search = async (q: string, limit = 10) => (await searchKnowledge(db, q, limit, never)).items;

let ada: { personId: string; isAdmin: boolean };
let member: string;
let team: string;

beforeEach(async () => {
  await resetDatabase();
  const [row] = await db
    .insert(teams)
    .values({ directoryId: "/engineering", name: "Engineering" })
    .returning();
  team = row!.id;
  const user = await createUser("member", { name: "Ada Author", email: "ada@example.org" });
  await db.insert(userTeams).values({ userId: user.id, teamId: team });
  ada = { personId: user.id, isAdmin: false };
  member = (await createUser("member", { email: "max@example.org" })).id;
  await putProcessSettings(db, { periods: DEFAULT_PERIODS, timeZone: "Europe/Amsterdam" });
});

function note(overrides: Partial<Record<keyof NoteInput, unknown>> = {}): NoteInput {
  return noteInputSchema.parse({
    type: "update",
    impact: "small",
    title: "New onboarding checklist",
    teamId: team,
    tagIds: [],
    summary: "We use one checklist for every new colleague.",
    body: "The checklist lives in the wiki. Laptops are ordered two weeks ahead.",
    links: [],
    relatedIds: [],
    personalDataConfirmed: true,
    ...overrides,
  });
}

describe("the index", () => {
  it("takes Logbook entries as they change, never drafts", async () => {
    const first = await createNote(db, ada, note());
    await createNote(
      db,
      ada,
      note({ type: "learning", title: "Remote retrospectives", summary: "Short and weekly.", body: "" }),
    );
    await saveDraft(
      db,
      ada,
      proposalDraftSchema.parse({
        title: "Onboarding budget draft",
        question: "Should onboarding get a budget?",
        reversibility: "two_way",
        deciderId: ada.personId,
        teamId: team,
        objectionPeriodDays: "1",
      }),
    );
    // Nothing searchable before the worker runs.
    expect(await search("onboarding")).toEqual([]);

    expect(await index()).toEqual({ read: 2 });
    const hits = await search("onboarding");
    expect(hits.map((hit) => [hit.ref, hit.title, hit.path, hit.type])).toEqual([
      ["LB-1", "New onboarding checklist", "/logbook/LB-1", "update"],
    ]);
    expect(hits[0]!.id).toBe(`logbook:${first.id}`);

    // A word deep in the text, and the reference itself, find it too.
    expect((await search("laptops")).map((hit) => hit.ref)).toEqual(["LB-1"]);
    expect((await search("lb-2")).map((hit) => hit.ref)[0]).toBe("LB-2");

    // An edit is queued in its transaction and indexed by the next run.
    const [entry] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.ref, "LB-1"));
    await editNote(db, ada, first.id, note({ title: "Onboarding checklist for interns" }));
    expect(await db.select().from(knowledgeQueue)).toHaveLength(1);
    await index();
    expect((await search("interns")).map((hit) => hit.title)).toEqual(["Onboarding checklist for interns"]);
    const [after] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.ref, "LB-1"));
    expect(after!.id).toBe(entry!.id);
    expect(after!.updatedAt.getTime()).toBeGreaterThan(entry!.updatedAt.getTime());
  });

  it("keeps an unchanged document as it is, so it is not embedded again", async () => {
    const created = await createNote(db, ada, note());
    await index();
    const [before] = await db.select().from(knowledgeDocuments);
    await db.transaction((tx) => noteChanged(tx, "logbook", created.id));
    await index();
    const [after] = await db.select().from(knowledgeDocuments);
    expect(after!.updatedAt).toEqual(before!.updatedAt);
    expect(await db.select().from(knowledgeQueue)).toEqual([]);
  });

  it("indexes every document of a new source, removes gone ones, and drops removed sources", async () => {
    await createNote(db, ada, note());
    const docs = new Map<string, SourceDocument>();
    const doc = (title: string): SourceDocument => ({
      type: "page",
      ref: null,
      title,
      path: `/pages/${title.toLowerCase()}`,
      summary: "",
      body: `${title} explained.`,
      status: null,
      date: null,
      metadata: { team: "Engineering" },
    });
    docs.set("a", doc("Travel"));
    docs.set("b", doc("Expenses"));
    const pages: KnowledgeSource = {
      version: 1,
      document: async (_db, key) => docs.get(key) ?? null,
      keys: async () => [...docs.keys()],
    };
    // The Logbook was never indexed: its first run reads every entry.
    expect(await index({ pages })).toEqual({ read: 3 });
    expect(await getSetting(db, "knowledge")).toEqual({ versions: { logbook: 1, pages: 1 } });
    expect((await search("travel")).map((hit) => hit.id)).toEqual(["pages:a"]);
    expect(await getDocument(db, "pages:a")).toMatchObject({
      title: "Travel",
      body: "Travel explained.",
      metadata: { team: "Engineering" },
    });

    docs.delete("a");
    await db.transaction((tx) => noteChanged(tx, "pages", "a"));
    await index({ pages });
    expect(await search("travel")).toEqual([]);
    expect(await getDocument(db, "pages:a")).toBeNull();

    // A new version reads every document again; one gone meanwhile leaves.
    docs.delete("b");
    await index({ pages: { ...pages, version: 2 } });
    expect(await search("expenses")).toEqual([]);

    // A source no longer in the code leaves the index.
    docs.set("c", doc("Holidays"));
    await index({ pages: { ...pages, version: 3 } });
    expect(await search("holidays")).toHaveLength(1);
    await index();
    expect(await search("holidays")).toEqual([]);
    expect(await getSetting(db, "knowledge")).toEqual({ versions: { logbook: 1 } });
  });

  it("leaves out the documents of a module that is off", async () => {
    const created = await createNote(db, ada, note());
    await index();
    await enableModule(db, "logbook", false);
    expect(await search("onboarding")).toEqual([]);
    expect(await getDocument(db, `logbook:${created.id}`)).toBeNull();
    await enableModule(db, "logbook", true);
    expect(await search("onboarding")).toHaveLength(1);
  });
});

describe("the search API", () => {
  it("finds documents for members and fetches one", async () => {
    const created = await createNote(db, ada, note());
    await index();
    const found = await request("GET", "/api/v1/search?q=checklist", { userId: member });
    expect(found.status).toBe(200);
    expect(found.body.semantic).toBe(false);
    expect(found.body.items.map((hit: { id: string }) => hit.id)).toEqual([`logbook:${created.id}`]);
    expect(found.body.items[0].snippet).toContain(`${HIGHLIGHT_START}checklist${HIGHLIGHT_END}`);

    const document = await request("GET", `/api/v1/search/documents/logbook:${created.id}`, {
      userId: member,
    });
    expect(document.status).toBe(200);
    expect(document.body).toMatchObject({
      ref: "LB-1",
      title: "New onboarding checklist",
      summary: "We use one checklist for every new colleague.",
      metadata: { team: "Engineering", impact: "small" },
    });
    expect(document.body.body).toContain("Laptops are ordered");
  });

  it("refuses people without access and unknown documents", async () => {
    const nobody = await createUser(null);
    expect((await request("GET", "/api/v1/search?q=x")).status).toBe(401);
    expect((await request("GET", "/api/v1/search?q=x", { userId: nobody.id })).status).toBe(401);
    expect((await request("GET", "/api/v1/search?q=", { userId: member })).status).toBe(422);
    expect(
      (await request("GET", "/api/v1/search/documents/logbook:nothing", { userId: member })).status,
    ).toBe(404);
    expect((await request("GET", "/api/v1/search/documents/no%20id", { userId: member })).status).toBe(404);
  });
});
