import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  DEFAULT_PERIODS,
  decisionInputSchema,
  noteInputSchema,
  type NoteInput,
} from "@hub/shared/api/logbook";
import { HIGHLIGHT_END, HIGHLIGHT_START } from "@hub/shared/api/search";
import { proposalDraftSchema } from "@hub/shared/api/proposals";
import { enableModule } from "../core/modules";
import { getSetting } from "../core/settings";
import { getDb } from "../db/client";
import { knowledgeDocuments, knowledgeQueue, teams, userTeams } from "../db/schema";
import { createNote, editNote, logDecision } from "../modules/logbook/entries";
import { logbookKnowledge } from "../modules/logbook/knowledge";
import { saveDraft } from "../modules/logbook/process";
import { putProcessSettings } from "../modules/logbook/settings";
import { createUser, request, resetDatabase } from "../test/helpers";
import { indexKnowledge, processQueue } from "./indexer";
import { EVERYONE, personViewer, serviceViewer, type Viewer } from "./readers";
import { findKnowledge, getDocument, searchKnowledge, strongMatches } from "./search";
import { noteChanged, type KnowledgeSource, type SourceDocument } from "./source";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

const db = getDb();
const never = new AbortController().signal;
const sources = (extra: Record<string, KnowledgeSource> = {}) =>
  new Map<string, KnowledgeSource>([["logbook", logbookKnowledge], ...Object.entries(extra)]);
const index = (extra: Record<string, KnowledgeSource> = {}) => indexKnowledge(db, sources(extra), never);
/** What every member reads. */
const anyone: Viewer = { keys: [EVERYONE] };
const search = async (q: string, limit = 10, viewer = anyone) =>
  (await searchKnowledge(db, viewer, q, limit, never)).items;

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
      readers: "everyone",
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
    expect(await getSetting(db, "knowledge")).toEqual({
      versions: { logbook: logbookKnowledge.version, pages: 1 },
    });
    expect((await search("travel")).map((hit) => hit.id)).toEqual(["pages:a"]);
    expect(await getDocument(db, anyone, "pages:a")).toMatchObject({
      title: "Travel",
      body: "Travel explained.",
      metadata: { team: "Engineering" },
    });

    docs.delete("a");
    await db.transaction((tx) => noteChanged(tx, "pages", "a"));
    await index({ pages });
    expect(await search("travel")).toEqual([]);
    expect(await getDocument(db, anyone, "pages:a")).toBeNull();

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
    expect(await getSetting(db, "knowledge")).toEqual({ versions: { logbook: logbookKnowledge.version } });
  });

  it("leaves out the documents of a module that is off", async () => {
    const created = await createNote(db, ada, note());
    await index();
    await enableModule(db, "logbook", false);
    expect(await search("onboarding")).toEqual([]);
    expect(await getDocument(db, anyone, `logbook:${created.id}`)).toBeNull();
    await enableModule(db, "logbook", true);
    expect(await search("onboarding")).toHaveLength(1);
  });
});

describe("the search API", () => {
  const get = (query: string) => request("GET", `/api/v1/search?${query}`, { userId: member });
  const options = () => request("GET", "/api/v1/search/filters", { userId: member });

  it("combines filters before ranking, with inclusive local dates even on a short day", async () => {
    const when = (iso: string) => createNote(db, ada, note(), new Date(iso));
    await when("2026-03-28T22:59:59Z");
    await when("2026-03-28T23:00:00Z");
    await when("2026-03-29T21:59:59Z");
    await when("2026-03-29T22:00:00Z");
    await createNote(db, ada, note({ type: "learning" }), new Date("2026-03-29T21:59:59.500Z"));
    await index();
    const query = "q=checklist&timeZone=Europe/Berlin&from=2026-03-29&to=2026-03-29";
    const filtered = `${query}&source=logbook&team=${team}&type=update`;
    expect((await get(filtered)).body.items).toMatchObject([
      { ref: "LB-3", match: "words" },
      { ref: "LB-2", match: "words" },
    ]);
    expect((await get(`${filtered}&limit=1`)).body.items).toMatchObject([{ ref: "LB-3" }]);
    // A native date input sends the year one digit at a time.
    expect((await get("q=checklist&from=0002-03-29")).body.items).toHaveLength(5);
    expect((await get(`${query}&team=${crypto.randomUUID()}`)).body.items).toEqual([]);
    expect((await get("q=LB-2&source=handbook")).body.items).toEqual([]);
    expect((await get("q=lb-2&limit=1")).body.items).toMatchObject([{ ref: "LB-2", match: "reference" }]);
    expect((await options()).body).toEqual({
      sources: ["logbook"],
      types: ["learning", "update"],
      teams: [{ id: team, name: "Engineering" }],
    });
    await enableModule(db, "logbook", false);
    expect((await get(filtered)).body.items).toEqual([]);
    expect((await options()).body).toEqual({ sources: [], types: [], teams: [] });
  });

  it("marks replaced decisions and links to the current readable decision outside the filters", async () => {
    const record = (title: string, supersedesId?: string) =>
      logDecision(
        db,
        ada,
        decisionInputSchema.parse({
          ...note(),
          type: "decision",
          title,
          supersedesId,
          reversibility: "two_way",
          decisionText: title,
          rationale: "We need a clear budget.",
          deciderId: ada.personId,
          howDecided: "role_decision",
          decidedOn: "2025-01-01",
        }),
      );
    const first = await record("Original budget");
    const next = await record("Interim budget", first.id);
    await index();
    const last = await record("Current budget", next.id);
    await index();
    const original = async () => (await get("q=Original&limit=1")).body.items[0];
    expect(await original()).toMatchObject({
      ref: "LB-1",
      status: "published",
      replaced: { current: { ref: "LB-3", path: "/logbook/LB-3" } },
    });
    expect((await get("q=LB-3")).body.items[0]).not.toHaveProperty("replaced");
    expect((await getDocument(db, anyone, `logbook:${first.id}`))?.metadata).toEqual({
      team: "Engineering",
      impact: "small",
    });
    await noteChanged(db, "logbook", last.id, { narrowsAccess: true });
    expect((await original()).replaced).toEqual({ current: null });
  });

  it("requires membership and validates filters", async () => {
    expect((await request("GET", "/api/v1/search/filters")).status).toBe(401);
    for (const bad of [
      "team=x",
      "type=*",
      "source=*",
      "from=2026-02-29",
      "from=2026-04-02&to=2026-04-01",
      "timeZone=nope",
    ]) {
      expect((await get(`q=x&${bad}`)).status).toBe(422);
    }
  });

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

describe("access per document", () => {
  const docs = new Map<string, SourceDocument>();
  const doc = (title: string, readers: SourceDocument["readers"]): SourceDocument => ({
    type: "page",
    ref: null,
    title,
    path: `/pages/${title.toLowerCase().replaceAll(" ", "-")}`,
    summary: "",
    body: `${title}: the budget for the whole year.`,
    status: null,
    date: null,
    metadata: {},
    readers,
  });
  const pages: KnowledgeSource = {
    version: 1,
    document: async (_db, key) => docs.get(key) ?? null,
    keys: async () => [...docs.keys()],
  };
  const titles = async (viewer: Viewer) =>
    (await search("budget", 10, viewer)).map((hit) => hit.title).sort();

  beforeEach(async () => {
    docs.clear();
    docs.set("shared", doc("Shared plan", "everyone"));
    docs.set("team", doc("Engineering plan", { teams: [team], people: [] }));
    docs.set("max", doc("Max plan", { teams: [], people: [member] }));
    docs.set("nobody", doc("Nobody plan", { teams: [], people: [] }));
    await index({ pages });
  });

  it("stores who may read each document, sorted, and existing documents are for everyone", async () => {
    const rows = await db
      .select({ key: knowledgeDocuments.key, readers: knowledgeDocuments.readers })
      .from(knowledgeDocuments);
    expect(Object.fromEntries(rows.map((row) => [row.key, row.readers]))).toEqual({
      shared: ["everyone"],
      team: [`team:${team}`],
      max: [`person:${member}`],
      nobody: [],
    });
    // A row written without readers (as before they existed) is for everyone.
    await db.insert(knowledgeDocuments).values({
      source: "pages",
      key: "old",
      type: "page",
      title: "Old budget",
      path: "/old",
      contentHash: "x",
    });
    expect((await search("budget")).map((hit) => hit.title)).toContain("Old budget");
  });

  it("finds and opens a document only for its readers", async () => {
    const adaViewer = await personViewer(db, ada.personId);
    const maxViewer = await personViewer(db, member);
    expect(await titles(adaViewer)).toEqual(["Engineering plan", "Shared plan"]);
    expect(await titles(maxViewer)).toEqual(["Max plan", "Shared plan"]);
    expect(await getDocument(db, adaViewer, "pages:team")).toMatchObject({ title: "Engineering plan" });
    expect(await getDocument(db, maxViewer, "pages:team")).toBeNull();
    expect(await getDocument(db, adaViewer, "pages:max")).toBeNull();
    expect(await getDocument(db, maxViewer, "pages:max")).toMatchObject({ title: "Max plan" });
    // An admin reads what their teams read, nothing more.
    const admin = await createUser("admin");
    expect(await titles(await personViewer(db, admin.id))).toEqual(["Shared plan"]);
    // Bots: what every member reads, and what the teams of their token read.
    expect(await titles(serviceViewer([]))).toEqual(["Shared plan"]);
    expect(await titles(serviceViewer([team]))).toEqual(["Engineering plan", "Shared plan"]);
    // Only these sources, still only what the viewer may read.
    const only = await findKnowledge(db, maxViewer, "budget", 10, never, ["pages"]);
    expect(only.items.map((item) => item.hit.title).sort()).toEqual(["Max plan", "Shared plan"]);
  });

  it("follows changes of readers and of teams", async () => {
    // The team's documents become everyone's.
    docs.set("team", doc("Engineering plan", "everyone"));
    await db.transaction((tx) => noteChanged(tx, "pages", "team"));
    await index({ pages });
    expect(await titles(await personViewer(db, member))).toEqual([
      "Engineering plan",
      "Max plan",
      "Shared plan",
    ]);

    // A team that is gone at the provider reads nothing of its own any more.
    docs.set("team", doc("Engineering plan", { teams: [team], people: [] }));
    await db.transaction((tx) => noteChanged(tx, "pages", "team"));
    await index({ pages });
    expect(await titles(await personViewer(db, ada.personId))).toEqual(["Engineering plan", "Shared plan"]);
    await db.update(teams).set({ isActive: false }).where(eq(teams.id, team));
    expect(await titles(await personViewer(db, ada.personId))).toEqual(["Shared plan"]);
  });

  it("hides a document at once when its readers may shrink, until the index stores them again", async () => {
    const maxViewer = await personViewer(db, member);
    const adaViewer = await personViewer(db, ada.personId);
    // Only the team reads it now, and the index has not run yet.
    docs.set("shared", doc("Shared plan", { teams: [team], people: [] }));
    await db.transaction((tx) => noteChanged(tx, "pages", "shared", { narrowsAccess: true }));
    expect(await titles(maxViewer)).toEqual(["Max plan"]);
    expect(await getDocument(db, maxViewer, "pages:shared")).toBeNull();
    expect(await titles(adaViewer)).toEqual(["Engineering plan"]);
    await index({ pages });
    expect(await titles(maxViewer)).toEqual(["Max plan"]);
    expect(await titles(adaViewer)).toEqual(["Engineering plan", "Shared plan"]);

    // Readers that stay the same come back, and the document is not embedded again.
    const [before] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.key, "max"));
    await db.transaction((tx) => noteChanged(tx, "pages", "max", { narrowsAccess: true }));
    expect(await titles(maxViewer)).toEqual([]);
    await index({ pages });
    expect(await titles(maxViewer)).toEqual(["Max plan"]);
    const [after] = await db.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.key, "max"));
    expect(after!.updatedAt).toEqual(before!.updatedAt);
  });

  it("never stores readers it read before a change took them away", async () => {
    const maxViewer = await personViewer(db, member);
    await db.transaction((tx) => noteChanged(tx, "pages", "shared"));
    // The index reads the document, then a change restricts it before the index stores it.
    let raced = false;
    let beforeNextRound: string[] = [];
    const racing: KnowledgeSource = {
      ...pages,
      document: async (_db, key) => {
        const read = docs.get(key) ?? null;
        if (!raced) {
          raced = true;
          docs.set(key, doc("Shared plan", { teams: [team], people: [] }));
          await db.transaction((tx) => noteChanged(tx, "pages", key, { narrowsAccess: true }));
        } else beforeNextRound = await titles(maxViewer);
        return read;
      },
    };
    await processQueue(db, new Map([["pages", racing]]), never);
    // What the first round read was out of date: Max never found it again.
    expect(beforeNextRound).toEqual(["Max plan"]);
    // The next round read the new state: still not for Max, now for the team.
    expect(await titles(maxViewer)).toEqual(["Max plan"]);
    expect(await titles(await personViewer(db, ada.personId))).toEqual(["Engineering plan", "Shared plan"]);
    expect(await db.select().from(knowledgeQueue)).toEqual([]);
  });

  it("filters the search API by the signed-in person", async () => {
    const asAda = await request("GET", "/api/v1/search?q=budget", { userId: ada.personId });
    expect(asAda.body.items.map((hit: { id: string }) => hit.id).sort()).toEqual([
      "pages:shared",
      "pages:team",
    ]);
    const asMax = await request("GET", "/api/v1/search?q=budget", { userId: member });
    expect(asMax.body.items.map((hit: { id: string }) => hit.id).sort()).toEqual([
      "pages:max",
      "pages:shared",
    ]);
    expect(
      (await request("GET", "/api/v1/search/documents/pages:team", { userId: ada.personId })).status,
    ).toBe(200);
    expect((await request("GET", "/api/v1/search/documents/pages:team", { userId: member })).status).toBe(
      404,
    );
  });
});

describe("strong matches (meeting prep)", () => {
  const docs = new Map<string, SourceDocument>();
  const doc = (
    type: string,
    ref: string | null,
    title: string,
    readers: SourceDocument["readers"] = "everyone",
  ): SourceDocument => ({
    type,
    ref,
    title,
    path: `/pages/${title.toLowerCase().replaceAll(" ", "-")}`,
    summary: "",
    body: `${title}.`,
    status: null,
    date: null,
    metadata: {},
    readers,
  });
  const pages: KnowledgeSource = {
    version: 1,
    document: async (_db, key) => docs.get(key) ?? null,
    keys: async () => [...docs.keys()],
  };
  const titles = async (
    text: { title: string; body: string },
    types: string[] | null = ["decision"],
    limit = 3,
  ) =>
    (await strongMatches(db, anyone, text, { found: { sources: ["pages"], types } }, limit, never)).found.map(
      (hit) => hit.title,
    );

  beforeEach(async () => {
    docs.clear();
    docs.set("budget", doc("decision", "XB-1", "Budget review for 2027"));
    docs.set("code", doc("decision", "XB-2", "Code review rules"));
    docs.set("coffee", doc("decision", "XB-3", "Coffee machine"));
    docs.set("checklist", doc("page", null, "Budget review checklist"));
    docs.set("secret", doc("decision", "XB-4", "Budget review notes", { teams: [], people: [] }));
    await index({ pages });
  });

  it("finds what the text names and what has every word of its title, only of the kind asked for", async () => {
    const meeting = { title: "Budget review", body: "Agenda: see xb-3 and last year's numbers." };
    // Named first; one shared word ("review") is not enough; nothing others may not read.
    expect(await titles(meeting)).toEqual(["Coffee machine", "Budget review for 2027"]);
    expect(await titles(meeting, ["page"])).toEqual(["Budget review checklist"]);
    expect(await titles(meeting, ["decision"], 1)).toEqual(["Coffee machine"]);
    // Several kinds at once, each up to the limit.
    const both = await strongMatches(
      db,
      anyone,
      meeting,
      {
        decisions: { sources: ["pages"], types: ["decision"] },
        pages: { sources: ["pages"], types: ["page"] },
      },
      1,
      never,
    );
    expect(both.decisions.map((hit) => hit.title)).toEqual(["Coffee machine"]);
    expect(both.pages.map((hit) => hit.title)).toEqual(["Budget review checklist"]);
  });

  it("finds nothing for a title of one word without a reference", async () => {
    expect(await titles({ title: "Budget", body: "" })).toEqual([]);
    // "or" is a word of the title, not search syntax: no document has both words.
    expect(await titles({ title: "Budget or coffee", body: "" })).toEqual([]);
    expect(await titles({ title: "Weekly", body: "Budget and review." })).toEqual([]);
  });
});
