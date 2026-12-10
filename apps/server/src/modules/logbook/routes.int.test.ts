import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db/client";
import { teams, userTeams } from "../../db/schema";
import { createUser, request, resetDatabase } from "../../test/helpers";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

const db = getDb();
let ada: string; // member of Engineering
let dan: string; // member of Engineering
let amy: string; // admin
let tech: string;

beforeEach(async () => {
  await resetDatabase();
  const [team] = await db
    .insert(teams)
    .values({ directoryId: "/engineering", name: "Engineering" })
    .returning();
  tech = team!.id;
  ada = (await createUser("member", { name: "Ada", email: "ada@example.org" })).id;
  dan = (await createUser("member", { name: "Dan", email: "dan@example.org" })).id;
  amy = (await createUser("admin", { name: "Amy", email: "amy@example.org" })).id;
  await db.insert(userTeams).values([
    { userId: ada, teamId: tech },
    { userId: dan, teamId: tech },
  ]);
});

const decision = (overrides: Record<string, unknown> = {}) => ({
  type: "decision",
  title: "Laptop budget per person",
  summary: "Each new laptop may cost up to 1,600 EUR.",
  impact: "large",
  teamId: tech,
  decisionText: "The laptop budget is 1,600 EUR per person.",
  rationale: "Prices rose.",
  reversibility: "two_way",
  howDecided: "role_decision",
  deciderId: dan,
  decidedOn: "2026-01-02",
  personalDataConfirmed: true,
  ...overrides,
});

describe("the Logbook API", () => {
  it("needs a signed-in person, and admins for the administration", async () => {
    expect((await request("GET", "/api/v1/logbook/timeline")).status).toBe(401);
    expect((await request("GET", "/api/v1/logbook/important")).status).toBe(401);
    expect((await request("GET", "/api/v1/logbook/timeline", { userId: ada })).status).toBe(200);
    expect((await request("GET", "/api/v1/logbook/admin/tags", { userId: ada })).status).toBe(403);
    expect(
      (await request("POST", "/api/v1/logbook/admin/tags", { userId: ada, body: { name: "X" } })).status,
    ).toBe(403);
    expect((await request("GET", "/api/v1/logbook/admin/settings", { userId: amy })).status).toBe(200);
  });

  it("logs a decision, shows it on the timeline, its page and the overview card", async () => {
    const created = await request("POST", "/api/v1/logbook/entries", { userId: ada, body: decision() });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ number: 1 });

    const timeline = await request("GET", "/api/v1/logbook/timeline?type=decision", { userId: dan });
    expect(
      timeline.body.items.map((item: { title: string; pinned: boolean }) => [item.title, item.pinned]),
    ).toEqual([["Laptop budget per person", true]]);
    const page = await request("GET", "/api/v1/logbook/entries/LB-1", { userId: dan });
    expect(page.body).toMatchObject({
      number: 1,
      decision: { decider: { name: "Dan" } },
      outcome: { result: "recorded" },
      proposal: null,
      may: { edit: false, addAddendum: true, changeImpact: true },
    });
    const important = await request("GET", "/api/v1/logbook/important", { userId: dan });
    expect(important.body.items).toHaveLength(1);
    expect(important.body.items[0]).toMatchObject({
      number: 1,
      title: "Laptop budget per person",
      team: "Engineering",
    });
  });

  it("requires the personal-data confirmation on every content form", async () => {
    const refused = await request("POST", "/api/v1/logbook/entries", {
      userId: ada,
      body: decision({ personalDataConfirmed: false }),
    });
    expect(refused.status).toBe(422);
    expect(Object.keys(refused.body.error.fields)).toContain("personalDataConfirmed");
  });

  it("runs a proposal through the consent process", async () => {
    const draft = await request("POST", "/api/v1/logbook/proposals", {
      userId: ada,
      body: {
        title: "Four-day week",
        question: "Should we try a four-day week?",
        body: "Focus time is scarce.",
        proposalText: "We try it for three months.",
        impact: "large",
        reversibility: "two_way",
        deciderId: dan,
        feedbackGiverIds: [amy],
        teamId: tech,
        objectionPeriodDays: 1,
      },
    });
    expect(draft.status).toBe(201);
    const { id, number } = draft.body as { id: string; number: number };
    // Drafts are private.
    expect((await request("GET", `/api/v1/logbook/entries/${number}`, { userId: dan })).status).toBe(404);
    expect(
      (await request("GET", `/api/v1/logbook/entries/${number}/draft`, { userId: ada })).body,
    ).toMatchObject({
      title: "Four-day week",
      summary: null,
      feedbackGiverIds: [amy],
    });
    const submit = (userId: string, personalDataConfirmed: boolean) =>
      request("POST", `/api/v1/logbook/proposals/${id}/submit`, { userId, body: { personalDataConfirmed } });
    expect((await submit(ada, false)).status).toBe(422);
    expect((await submit(ada, true)).status).toBe(204);

    const tasks = await request("GET", "/api/v1/logbook/tasks", { userId: amy });
    expect(tasks.body.items.map((t: { kind: string }) => t.kind)).toEqual(["feedback"]);
    expect(
      (
        await request("POST", `/api/v1/logbook/proposals/${id}/responses`, {
          userId: amy,
          body: { kind: "feedback", text: "Good idea.", personalDataConfirmed: true },
        })
      ).status,
    ).toBe(201);
    expect(
      (await request("POST", `/api/v1/logbook/proposals/${id}/objection-round`, { userId: dan })).status,
    ).toBe(403);
    expect(
      (await request("POST", `/api/v1/logbook/proposals/${id}/objection-round`, { userId: ada })).status,
    ).toBe(200);
    expect(
      (await request("POST", `/api/v1/logbook/proposals/${id}/go`, { userId: amy, body: { version: 1 } }))
        .status,
    ).toBe(204);

    const page = await request("GET", `/api/v1/logbook/entries/${number}`, { userId: dan });
    expect(page.body.proposal).toMatchObject({
      status: "objection_round",
      readiness: { ready: true },
      permissions: { publish: true },
    });
    const published = await request("POST", `/api/v1/logbook/proposals/${id}/publish`, {
      userId: dan,
      body: {
        version: 1,
        summary: "We try a four-day week for three months.",
        finalText: "We try it for three months.",
        rationale: "Focus time matters.",
        personalDataConfirmed: true,
      },
    });
    expect(published.status).toBe(204);
    const decided = await request("GET", `/api/v1/logbook/entries/${number}`, { userId: ada });
    expect(decided.body).toMatchObject({ status: "decided", outcome: { result: "adopted" } });
    expect((await request("GET", "/api/v1/logbook/important", { userId: ada })).body.items).toHaveLength(1);
    const history = await request("GET", `/api/v1/logbook/entries/${number}/history`, { userId: ada });
    expect(history.body.events.map((e: { action: string }) => e.action)).toEqual([
      "proposal.submitted",
      "proposal.feedback_given",
      "proposal.objection_round_started",
      "proposal.go_given",
      "proposal.decided",
    ]);
  });

  it("lets admins manage tags and the process settings", async () => {
    const created = await request("POST", "/api/v1/logbook/admin/tags", {
      userId: amy,
      body: { name: "Budget" },
    });
    expect(created.status).toBe(201);
    expect(
      (
        await request("PATCH", `/api/v1/logbook/admin/tags/${created.body.id}`, {
          userId: amy,
          body: { active: false },
        })
      ).status,
    ).toBe(204);
    expect((await request("GET", "/api/v1/logbook/admin/tags", { userId: amy })).body.items).toEqual([
      { id: created.body.id, name: "Budget", active: false, entries: 0 },
    ]);
    const tooShort = await request("PUT", "/api/v1/logbook/admin/settings", {
      userId: amy,
      body: {
        periods: { two_way: { feedback: 0, objection: 1 }, one_way: { feedback: 5, objection: 3 } },
        timeZone: "Europe/Berlin",
      },
    });
    expect(tooShort.status).toBe(422);
    const saved = await request("PUT", "/api/v1/logbook/admin/settings", {
      userId: amy,
      body: {
        periods: { two_way: { feedback: 3, objection: 2 }, one_way: { feedback: 7, objection: 4 } },
        timeZone: "Europe/Berlin",
      },
    });
    expect(saved.body).toMatchObject({ periods: { two_way: { feedback: 3 } }, timeZone: "Europe/Berlin" });
    const defaults = await request("GET", "/api/v1/logbook/proposal-defaults", { userId: ada });
    expect(defaults.body).toMatchObject({ timeZone: "Europe/Berlin", one_way: { objectionPeriodDays: 4 } });
  });
});
