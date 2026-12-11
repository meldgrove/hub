import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PERIODS,
  decisionInputSchema,
  noteInputSchema,
  timelineQuerySchema,
  type DecisionInput,
  type NoteInput,
} from "@hub/shared/api/logbook";
import { proposalDraftSchema } from "@hub/shared/api/proposals";
import { getDb } from "../../db/client";
import { auditLog, teams, userTeams } from "../../db/schema";
import { logbookEntries, logbookOutcomes, logbookRevisions, logbookTags } from "./schema";
import { AppError } from "../../http/errors";
import { createUser, resetDatabase } from "../../test/helpers";
import { addAddendum, changeImpact, createNote, editNote, logDecision } from "./entries";
import { saveDraft } from "./process";
import {
  findEntry,
  getEntryDetail,
  getEntryHistory,
  listImportantDecisions,
  listTimeline,
  searchEntriesForPicker,
} from "./queries";
import type { Actor } from "./rules";
import { putProcessSettings } from "./settings";
import { createTag, updateTag } from "./tags";

// Ported from the Logbook's entry tests.
const db = getDb();
let ada: Actor; // member of Engineering
let dan: Actor; // member of Operations
let amy: Actor; // admin in Operations
let amyPrincipal: Awaited<ReturnType<typeof createUser>>;
let tech: string;
let ops: string;
let budget: string;
let tools: string;

beforeEach(async () => {
  await resetDatabase();
  const [techRow, opsRow] = await db
    .insert(teams)
    .values([
      { directoryId: "/engineering", name: "Engineering" },
      { directoryId: "/operations", name: "Operations" },
    ])
    .returning();
  tech = techRow!.id;
  ops = opsRow!.id;
  const person = async (role: "member" | "admin", name: string, teamId: string) => {
    const user = await createUser(role, { name, email: `${name.split(" ")[0]!.toLowerCase()}@example.org` });
    await db.insert(userTeams).values({ userId: user.id, teamId });
    return user;
  };
  const adaRow = await person("member", "Ada Author", tech);
  const danRow = await person("member", "Dan Decider", ops);
  amyPrincipal = await person("admin", "Amy Admin", ops);
  ada = { personId: adaRow.id, isAdmin: false };
  dan = { personId: danRow.id, isAdmin: false };
  amy = { personId: amyPrincipal.id, isAdmin: true };
  await putProcessSettings(db, { periods: DEFAULT_PERIODS, timeZone: "Europe/Amsterdam" });
  const principal = {
    ...amyPrincipal,
    kind: "user" as const,
    role: "admin" as const,
    image: null,
    locale: "en" as const,
  };
  budget = (await createTag(db, principal, "Budget")).id;
  tools = (await createTag(db, principal, "Tools")).id;
});

function updateInput(overrides: Partial<Record<keyof NoteInput, unknown>> = {}): NoteInput {
  return noteInputSchema.parse({
    type: "update",
    impact: "small",
    title: "New onboarding checklist",
    teamId: tech,
    tagIds: [budget],
    summary: "We use one checklist for every new colleague.",
    body: "The checklist lives in the wiki.",
    links: ["https://example.org/checklist"],
    relatedIds: [],
    personalDataConfirmed: true,
    ...overrides,
  });
}

function recordInput(overrides: Partial<Record<keyof DecisionInput, unknown>> = {}): DecisionInput {
  return decisionInputSchema.parse({
    type: "decision",
    impact: "medium",
    reversibility: "two_way",
    title: "Laptop budget per person",
    teamId: ops,
    tagIds: [],
    summary: "Each new laptop may cost up to 1,600 EUR.",
    links: [],
    decisionText: "The laptop budget is 1,600 EUR per person.",
    rationale: "Prices rose; the old limit no longer covers the standard model.",
    deciderId: dan.personId,
    involvedIds: [ada.personId],
    howDecided: "role_decision",
    decidedOn: "2026-11-02",
    personalDataConfirmed: true,
    ...overrides,
  });
}

async function expectError(promise: Promise<unknown>, status: AppError["status"], field?: string) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).status).toBe(status);
  if (field) expect(Object.keys((error as AppError).fields ?? {})).toContain(field);
}

async function detail(number: number, viewer: Actor = ada) {
  const row = (await findEntry(db, number, viewer.personId))!;
  return getEntryDetail(db, row, viewer);
}

describe("updates", () => {
  it("publishes an update with revision 1, tags, links and an event", async () => {
    const created = await createNote(db, ada, updateInput());
    expect(created.number).toBe(1);
    expect(await detail(created.number)).toMatchObject({
      type: "update",
      impact: "small",
      status: "published",
      title: "New onboarding checklist",
      team: { name: "Engineering" },
      author: { name: "Ada Author" },
      links: ["https://example.org/checklist"],
      editedAt: null,
      tags: [{ name: "Budget" }],
      may: { edit: true, addAddendum: false, changeImpact: true },
    });
    const history = await getEntryHistory(db, created.id);
    expect(history.revisions.map((r) => r.revision)).toEqual([1]);
    expect(history.events.map((e) => e.action)).toEqual(["entry.published"]);
  });

  it("saves an edit by the author as a new revision, and none when nothing changed", async () => {
    const created = await createNote(db, ada, updateInput());
    await expect(editNote(db, ada, created.id, updateInput())).resolves.toBeUndefined();
    const revision = await editNote(
      db,
      ada,
      created.id,
      updateInput({ summary: "One checklist for everyone.", tagIds: [tools] }),
    );
    expect(revision).toBe(2);
    const edited = await detail(created.number);
    expect(edited.summary).toBe("One checklist for everyone.");
    expect(edited.editedAt).not.toBeNull();
    const history = await getEntryHistory(db, created.id);
    expect(history.revisions.map((r) => [r.revision, r.summary, r.tags])).toEqual([
      [1, "We use one checklist for every new colleague.", ["Budget"]],
      [2, "One checklist for everyone.", ["Tools"]],
    ]);
    expect(history.events.map((e) => e.action)).toEqual(["entry.published", "entry.edited"]);
  });

  it("lets only the author edit an update, with one of their teams", async () => {
    const created = await createNote(db, ada, updateInput());
    await expectError(editNote(db, amy, created.id, updateInput({ title: "Hijacked" })), 403);
    await expectError(editNote(db, ada, created.id, updateInput({ teamId: ops })), 422, "teamId");
    await expectError(createNote(db, ada, updateInput({ teamId: ops })), 422, "teamId");
  });

  it("rejects inactive tags but keeps one that was deactivated after publishing", async () => {
    const created = await createNote(db, ada, updateInput());
    await updateTag(db, { ...amyPrincipal, kind: "user", role: "admin", image: null, locale: "en" }, budget, {
      active: false,
    });
    await expectError(createNote(db, ada, updateInput()), 422, "tagIds");
    await expect(editNote(db, ada, created.id, updateInput({ title: "Still tagged" }))).resolves.toBe(2);
  });

  it("links related entries, but not to itself", async () => {
    const first = await createNote(db, ada, updateInput());
    const second = await createNote(db, ada, updateInput({ title: "Second", relatedIds: [first.id] }));
    expect((await detail(second.number)).related.map((r) => r.number)).toEqual([first.number]);
    await expectError(
      editNote(db, ada, first.id, updateInput({ relatedIds: [first.id] })),
      422,
      "relatedIds",
    );
  });
});

describe("impact and addenda", () => {
  it("impact can be changed by the author, the decider and an admin, and is recorded", async () => {
    const decision = await logDecision(db, amy, recordInput({ involvedIds: [] }));
    await changeImpact(db, amy, decision.id, "large");
    await changeImpact(db, dan, decision.id, "small");
    await changeImpact(db, { ...ada, isAdmin: true }, decision.id, "medium");
    await expectError(changeImpact(db, ada, decision.id, "large"), 403);
    await changeImpact(db, amy, decision.id, "medium"); // unchanged: no event
    const history = await getEntryHistory(db, decision.id);
    expect(
      history.events
        .filter((e) => e.action === "entry.impact_changed")
        .map((e) => [e.details.from, e.details.to]),
    ).toEqual([
      ["medium", "large"],
      ["large", "small"],
      ["small", "medium"],
    ]);
  });

  it("addenda can be added to decisions by the author, the decider and an admin, but nobody else", async () => {
    const record = await logDecision(db, amy, recordInput({ involvedIds: [] }));
    const text = (value: string) => ({ text: value, personalDataConfirmed: true }) as const;
    await addAddendum(db, amy, record.id, text("From the author."));
    await addAddendum(db, dan, record.id, text("From the decider."));
    await addAddendum(db, { ...ada, isAdmin: true }, record.id, text("From an admin."));
    await expectError(addAddendum(db, ada, record.id, text("From someone else.")), 403);
    expect((await detail(record.number)).addenda.map((a) => [a.text, a.author.name])).toEqual([
      ["From the author.", "Amy Admin"],
      ["From the decider.", "Dan Decider"],
      ["From an admin.", "Ada Author"],
    ]);
    const update = await createNote(db, ada, updateInput());
    await expectError(addAddendum(db, ada, update.id, text("x")), 403);
  });
});

describe("logged decisions", () => {
  it("publish the decision with its outcome, decider and involved people", async () => {
    const record = await logDecision(db, ada, recordInput({ teamId: tech }));
    expect(await detail(record.number)).toMatchObject({
      type: "decision",
      status: "published",
      decision: { decider: { name: "Dan Decider" }, howDecided: "role_decision", reversibility: "two_way" },
      outcome: {
        result: "recorded",
        finalText: "The laptop budget is 1,600 EUR per person.",
        decidedOn: "2026-11-02",
      },
      involved: [{ name: "Ada Author" }],
    });
  });

  it("accept only people with access, and no decision date in the future", async () => {
    const nobody = await createUser(null);
    await expectError(
      logDecision(db, ada, recordInput({ teamId: tech, deciderId: nobody.id })),
      422,
      "deciderId",
    );
    await expectError(
      logDecision(
        db,
        ada,
        recordInput({ teamId: tech, decidedOn: "2026-11-05" }),
        new Date("2026-11-04T09:00:00Z"),
      ),
      422,
      "decidedOn",
    );
  });

  it("flag the replaced decision as superseded; it keeps its status", async () => {
    const old = await logDecision(db, ada, recordInput({ teamId: tech }));
    const replacement = await logDecision(
      db,
      ada,
      recordInput({ teamId: tech, title: "New", supersedesId: old.id }),
    );
    expect(await detail(old.number)).toMatchObject({
      status: "published",
      supersededBy: { number: replacement.number, title: "New" },
    });
    await expectError(
      logDecision(db, ada, recordInput({ teamId: tech, supersedesId: old.id })),
      422,
      "supersedesId",
    );
    const update = await createNote(db, ada, updateInput());
    await expectError(
      logDecision(db, ada, recordInput({ teamId: tech, supersedesId: update.id })),
      422,
      "supersedesId",
    );
  });
});

describe("timeline", () => {
  async function publishSample() {
    const update = await createNote(db, ada, updateInput(), new Date("2026-11-02T09:00:00Z"));
    const record = await logDecision(
      db,
      dan,
      recordInput({ tagIds: [tools], affectedTeamIds: [tech], involvedIds: [] }),
      new Date("2026-11-03T22:30:00Z"), // Nov 3, 23:30 in Amsterdam
    );
    const german = await createNote(
      db,
      dan,
      updateInput({
        title: "Neue Regeln für Entscheidungen",
        teamId: ops,
        tagIds: [],
        summary: "Wir dokumentieren alle Entscheidungen im Entscheidungsprotokoll.",
        body: "",
      }),
      new Date("2026-11-04T08:00:00Z"),
    );
    return { update, record, german };
  }

  const titles = async (params: Record<string, string>) =>
    (await listTimeline(db, timelineQuerySchema.parse(params))).items.map((item) => item.title);

  it("lists entries newest first and filters them", async () => {
    await publishSample();
    expect(await titles({})).toEqual([
      "Neue Regeln für Entscheidungen",
      "Laptop budget per person",
      "New onboarding checklist",
    ]);
    expect(await titles({ type: "decision" })).toEqual(["Laptop budget per person"]);
    expect(await titles({ type: "learning" })).toEqual([]);
    expect(await titles({ status: "decided" })).toEqual(["Laptop budget per person"]);
    expect(await titles({ impact: "medium" })).toEqual(["Laptop budget per person"]);
    expect(await titles({ how: "role_decision", reversibility: "two_way" })).toEqual([
      "Laptop budget per person",
    ]);
    expect(await titles({ affected: tech })).toEqual(["Laptop budget per person"]);
    expect(await titles({ team: ops })).toEqual([
      "Neue Regeln für Entscheidungen",
      "Laptop budget per person",
    ]);
    expect(await titles({ tag: tools })).toEqual(["Laptop budget per person"]);
    expect(await titles({ person: ada.personId })).toEqual(["New onboarding checklist"]);
  });

  it("filters by calendar days in the process time zone", async () => {
    await publishSample();
    expect(await titles({ from: "2026-11-03", to: "2026-11-03" })).toEqual(["Laptop budget per person"]);
    expect(await titles({ to: "2026-11-02" })).toEqual(["New onboarding checklist"]);
  });

  it("finds entries by English and German word forms, rationale, addenda and LB number", async () => {
    const { update, record } = await publishSample();
    expect(await titles({ q: "checklists" })).toEqual(["New onboarding checklist"]);
    expect(await titles({ q: "Entscheidung" })).toEqual(["Neue Regeln für Entscheidungen"]);
    expect(await titles({ q: "standard model" })).toEqual(["Laptop budget per person"]);
    expect(await titles({ q: `LB-${update.number}` })).toEqual(["New onboarding checklist"]);
    await addAddendum(db, dan, record.id, {
      text: "Applies to monitors as well.",
      personalDataConfirmed: true,
    });
    expect(await titles({ q: "monitors" })).toEqual(["Laptop budget per person"]);
    expect(await titles({ q: "onboarding check" })).toEqual(["New onboarding checklist"]);
    expect(await titles({ q: "check onboarding" })).toEqual([]); // only the last word is a prefix
    expect(await titles({ q: "-!" })).toEqual([]);
  });

  it("never shows drafts", async () => {
    await saveDraft(
      db,
      ada,
      proposalDraftSchema.parse({
        title: "Laptop draft",
        question: "Should laptops cost more?",
        reversibility: "two_way",
        deciderId: dan.personId,
        teamId: tech,
        objectionPeriodDays: "1",
      }),
    );
    expect(await titles({})).toEqual([]);
    expect(await titles({ q: "laptop" })).toEqual([]);
    expect(await findEntry(db, 1, dan.personId)).toBeUndefined();
    expect(await findEntry(db, 1, ada.personId)).toBeDefined();
  });

  it("pages through entries", async () => {
    for (let i = 0; i < 27; i += 1) await createNote(db, ada, updateInput({ title: `Update ${i}` }));
    const first = await listTimeline(db, timelineQuerySchema.parse({}));
    const second = await listTimeline(db, timelineQuerySchema.parse({ page: "2" }));
    expect([first.items.length, first.hasMore, second.items.length, second.hasMore]).toEqual([
      25,
      true,
      2,
      false,
    ]);
  });

  it("puts Large entries of the last 14 days on top; the overview shows Large decisions in force", async () => {
    const day = 24 * 60 * 60 * 1000;
    const ago = (days: number) => new Date(Date.now() - days * day);
    await createNote(db, ada, updateInput({ title: "Old and large", impact: "large" }), ago(20));
    await createNote(db, ada, updateInput({ title: "Recent and large", impact: "large" }), ago(3));
    await createNote(db, ada, updateInput({ title: "Newest and small" }), ago(1));
    const replaced = await logDecision(
      db,
      ada,
      recordInput({ teamId: tech, title: "Replaced and large", impact: "large", decidedOn: "2025-01-01" }),
      ago(4),
    );
    await logDecision(
      db,
      ada,
      recordInput({
        teamId: tech,
        title: "Replacement",
        impact: "small",
        decidedOn: "2025-01-01",
        supersedesId: replaced.id,
      }),
      ago(5),
    );
    // A decision counts from when it was decided.
    const decidedLate = await logDecision(
      db,
      ada,
      recordInput({ teamId: tech, title: "Decided late", impact: "large", decidedOn: "2025-01-01" }),
      ago(30),
    );
    await db
      .update(logbookOutcomes)
      .set({ createdAt: ago(6) })
      .where(eq(logbookOutcomes.entryId, decidedLate.id));
    const timeline = await listTimeline(db, timelineQuerySchema.parse({}));
    expect(timeline.items.map((item) => [item.title, item.pinned])).toEqual([
      ["Recent and large", true],
      ["Decided late", true],
      ["Newest and small", false],
      ["Replaced and large", false],
      ["Replacement", false],
      ["Old and large", false],
    ]);
    expect((await listImportantDecisions(db)).items.map((item) => item.title)).toEqual(["Decided late"]);
  });

  it("offers only decisions that are not replaced yet for Supersedes", async () => {
    const { record } = await publishSample();
    const options = await searchEntriesForPicker(db, { supersedable: true });
    expect(options.map((o) => o.id)).toEqual([record.id]);
  });
});

describe("tags", () => {
  it("are created with unique names, renamed and deactivated, never deleted, with an audit entry", async () => {
    const principal = {
      ...amyPrincipal,
      kind: "user" as const,
      role: "admin" as const,
      image: null,
      locale: "en" as const,
    };
    const hiring = await createTag(db, principal, "Hiring");
    await expectError(createTag(db, principal, "hiring"), 422, "name");
    await updateTag(db, principal, hiring.id, { name: "Recruiting", active: false });
    const [row] = await db.select().from(logbookTags).where(eq(logbookTags.id, hiring.id));
    expect(row).toMatchObject({ name: "Recruiting", isActive: false });
    const error = await db
      .delete(logbookTags)
      .then(() => undefined)
      .catch((caught: unknown) => caught as { cause?: { code?: string } });
    expect(error?.cause?.code).toBe("23001");
    expect((await db.select().from(auditLog)).map((a) => a.action)).toContain("logbook.tag_updated");
  });
});

describe("no deletion", () => {
  it("refuses to delete published entries and to change revisions", async () => {
    const created = await createNote(db, ada, updateInput());
    for (const attempt of [
      db.delete(logbookEntries).where(eq(logbookEntries.id, created.id)),
      db.update(logbookRevisions).set({ title: "Changed" }),
      db.delete(logbookRevisions),
    ]) {
      const error = await attempt.then(
        () => undefined,
        (caught: unknown) => caught as { cause?: { code?: string } },
      );
      expect(error?.cause?.code).toBe("23001");
    }
  });
});
