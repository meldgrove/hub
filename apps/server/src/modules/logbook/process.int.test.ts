import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { decisionInputSchema, DEFAULT_PERIODS } from "@hub/shared/api/logbook";
import {
  proposalDraftSchema,
  publishSchema,
  type ChangeReversibilityInput,
  type ProposalDraftInput,
} from "@hub/shared/api/proposals";
import { getDb } from "../../db/client";
import {
  logbookEntries,
  logbookEvents,
  logbookOutcomes,
  logbookParticipants,
  logbookResponses,
  logbookVersions,
} from "./schema";
import { teams, users, userTeams } from "../../db/schema";
import { AppError } from "../../http/errors";
import { createUser, resetDatabase } from "../../test/helpers";
import { logDecision } from "./entries";
import {
  addParticipant,
  addVersion,
  answerQuestion,
  changeDecider,
  changeReversibility,
  discardDraft,
  extendDeadline,
  giveGo,
  postResponse,
  publishDecision,
  refreshReadiness,
  rejectProposal,
  removeParticipant,
  replaceConsentGiver,
  resolveObjection,
  saveDraft,
  startObjectionRound,
  submitProposal,
  withdrawGo,
  withdrawProposal,
} from "./process";
import { readiness, type Actor } from "./rules";
import { putProcessSettings } from "./settings";
import { loadProposal, loadProposals } from "./snapshot";
import { getEntryHistory } from "./queries";
import { getMyTasks, getProposalView } from "./view";

// Ported from the Logbook's process tests. Deadlines end in Amsterdam.
const db = getDb();
const ZONE = "Europe/Amsterdam";
let ada: Actor; // proposer
let dan: Actor; // decider
let amy: Actor; // admin, consent giver or feedback giver
let eve: Actor; // second consent giver
let techId: string;

// Monday 2026-11-02 and Wednesday 2026-11-04.
const MONDAY = new Date("2026-11-02T09:00:00Z");
const WEDNESDAY = new Date("2026-11-04T09:00:00Z");
const at = (date: string) => new Date(`${date}T09:00:00Z`);

beforeEach(async () => {
  await resetDatabase();
  const [tech] = await db.insert(teams).values({ directoryId: "/tech", name: "Tech" }).returning();
  techId = tech!.id;
  const person = async (role: "member" | "admin", name: string) => {
    const user = await createUser(role, { name, email: `${name.toLowerCase()}@example.org` });
    await db.insert(userTeams).values({ userId: user.id, teamId: techId });
    return { personId: user.id, isAdmin: role === "admin" };
  };
  ada = await person("member", "Ada");
  dan = await person("member", "Dan");
  amy = await person("admin", "Amy");
  eve = await person("member", "Eve");
  await putProcessSettings(db, { periods: DEFAULT_PERIODS, timeZone: ZONE });
});

function draftInput(overrides: Partial<Record<keyof ProposalDraftInput, unknown>> = {}): ProposalDraftInput {
  return proposalDraftSchema.parse({
    title: "Four-day week for the tech team",
    question: "Should the tech team try a four-day week?",
    body: "Focus time is scarce.",
    impact: "medium",
    proposalText: "We try a four-day week for three months.",
    reversibility: "two_way",
    deciderId: dan.personId,
    feedbackGiverIds: [amy.personId],
    teamId: techId,
    objectionPeriodDays: "1",
    feedbackDeadline: "2026-11-06",
    ...overrides,
  });
}

const oneWay = (overrides: Partial<Record<keyof ProposalDraftInput, unknown>> = {}) =>
  draftInput({
    reversibility: "one_way",
    reversibilityReason: "Contracts would change.",
    consentGiverIds: [amy.personId, eve.personId],
    feedbackGiverIds: [],
    feedbackDeadline: "2026-11-11",
    objectionPeriodDays: "3",
    ...overrides,
  });

function publish(overrides: { objectionHandling?: string; version?: number } = {}) {
  return publishSchema.parse({
    version: 1,
    summary: "The tech team tries a four-day week for three months.",
    finalText: "We try a four-day week for three months.",
    rationale: "Focus time matters.",
    personalDataConfirmed: true,
    ...overrides,
  });
}

const respond = (kind: "question" | "feedback" | "objection", text: string) =>
  ({ kind, text, personalDataConfirmed: true }) as const;
const version = (proposalText: string, changeNote: string | null = null) =>
  ({ proposalText, changeNote, personalDataConfirmed: true }) as const;
const go = (versionNumber: number) => ({ text: null, version: versionNumber });
const toOneWay = (
  consentGiverIds: string[],
  reversibilityReason = "Contracts",
): ChangeReversibilityInput => ({
  to: "one_way",
  reason: "Contracts change.",
  reversibilityReason,
  consentGiverIds,
  personalDataConfirmed: true,
});

async function submitted(input: ProposalDraftInput, now = WEDNESDAY) {
  const draft = await saveDraft(db, ada, input, undefined, now);
  await submitProposal(db, ada, draft.id, now);
  return draft;
}

/** Expects an AppError with this status (and an error on `field`). */
async function expectError(promise: Promise<unknown>, status: AppError["status"], field?: string) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error, "expected an AppError").toBeInstanceOf(AppError);
  expect((error as AppError).status).toBe(status);
  if (field) expect(Object.keys((error as AppError).fields ?? {})).toContain(field);
  return error as AppError;
}

async function state(entryId: string, now = WEDNESDAY) {
  const loaded = (await loadProposal(db, entryId))!;
  return { ...loaded, readiness: readiness(loaded.snapshot, now) };
}

describe("drafts", () => {
  it("are saved, edited and discarded without leaving rows behind", async () => {
    const draft = await saveDraft(db, ada, draftInput({ body: "", impact: "" }), undefined, WEDNESDAY);
    await saveDraft(db, ada, draftInput({ title: "Renamed" }), draft.id, WEDNESDAY);
    expect((await state(draft.id)).entry).toMatchObject({ status: "draft", title: "Renamed" });
    // Drafts are private: for anyone else they do not exist.
    await expectError(saveDraft(db, dan, draftInput(), draft.id, WEDNESDAY), 404);

    await discardDraft(db, ada, draft.id);
    expect(await db.select().from(logbookEntries)).toHaveLength(0);
    expect(await db.select().from(logbookParticipants)).toHaveLength(0);
    expect(await db.select().from(logbookEvents)).toHaveLength(0);
  });

  it("are checked completely on submit", async () => {
    const draft = await saveDraft(
      db,
      ada,
      oneWay({
        body: "",
        impact: "",
        reversibilityReason: "",
        consentGiverIds: [],
        feedbackDeadline: "2026-11-06",
      }),
      undefined,
      WEDNESDAY,
    );
    const error = await expectError(submitProposal(db, ada, draft.id, WEDNESDAY), 422);
    expect(Object.keys(error.fields ?? {}).sort()).toEqual([
      "body",
      "consentGiverIds",
      "feedbackDeadline",
      "impact",
      "reversibilityReason",
    ]);
  });

  it("let a person be consent giver and feedback giver at once (once per role)", async () => {
    const draft = await saveDraft(
      db,
      ada,
      oneWay({ consentGiverIds: [amy.personId], feedbackGiverIds: [amy.personId] }),
      undefined,
      WEDNESDAY,
    );
    await submitProposal(db, ada, draft.id, WEDNESDAY);
    expect((await state(draft.id)).snapshot.participants.map((p) => p.role).sort()).toEqual([
      "consent_giver",
      "feedback_giver",
    ]);
  });

  it("cannot have the proposer as consent giver", async () => {
    await expectError(
      saveDraft(db, ada, oneWay({ consentGiverIds: [ada.personId] }), undefined, WEDNESDAY),
      422,
      "consentGiverIds",
    );
  });

  it("cannot have the proposer as feedback giver, in the draft or added later", async () => {
    // Asking only themselves would let a proposer end both phases at once.
    await expectError(
      saveDraft(db, ada, draftInput({ feedbackGiverIds: [ada.personId] }), undefined, WEDNESDAY),
      422,
      "feedbackGiverIds",
    );
    const { id } = await submitted(draftInput({ feedbackGiverIds: [] }));
    await expectError(
      addParticipant(db, ada, id, { personId: ada.personId, role: "feedback_giver" }, WEDNESDAY),
      422,
      "personId",
    );
  });

  it("take the question as the summary when there is none, shortened to fit", async () => {
    const question = `${"Should we ".repeat(29)}try?`;
    const draft = await saveDraft(db, ada, draftInput({ question }), undefined, WEDNESDAY);
    const { summary } = (await state(draft.id)).entry;
    expect(summary).toHaveLength(280);
    expect(summary.endsWith("…")).toBe(true);
    await saveDraft(db, ada, draftInput({ question, summary: "Try a four-day week." }), draft.id, WEDNESDAY);
    expect((await state(draft.id)).entry.summary).toBe("Try a four-day week.");
  });

  it("use the admin's default periods for the feedback deadline", async () => {
    await putProcessSettings(db, {
      periods: { two_way: { feedback: 4, objection: 2 }, one_way: { feedback: 6, objection: 3 } },
      timeZone: ZONE,
    });
    const draft = await saveDraft(db, ada, draftInput({ feedbackDeadline: "" }), undefined, WEDNESDAY);
    expect((await state(draft.id)).proposal.feedbackDeadline).toBe("2026-11-10");
  });

  it("need one of the proposer's own teams", async () => {
    const [other] = await db.insert(teams).values({ directoryId: "/other", name: "Other" }).returning();
    await expectError(
      saveDraft(db, ada, draftInput({ teamId: other!.id }), undefined, WEDNESDAY),
      422,
      "teamId",
    );
    await expectError(saveDraft(db, ada, draftInput({ teamId: "" }), undefined, WEDNESDAY), 422, "teamId");
    // An admin may name any active team.
    await saveDraft(
      db,
      amy,
      draftInput({ teamId: other!.id, deciderId: dan.personId, feedbackGiverIds: [] }),
      undefined,
      WEDNESDAY,
    );
  });
});

describe("a two-way proposal", () => {
  it("goes from feedback to an early objection round to a published decision", async () => {
    const draft = await submitted(draftInput());
    expect((await state(draft.id)).entry.status).toBe("feedback");

    await expectError(startObjectionRound(db, ada, draft.id, WEDNESDAY), 409);
    await postResponse(db, amy, draft.id, respond("feedback", "Good idea."), WEDNESDAY);
    const deadline = await startObjectionRound(db, ada, draft.id, WEDNESDAY);
    expect(deadline).toBe("2026-11-05");

    await giveGo(db, amy, draft.id, go(1), WEDNESDAY);
    const ready = await state(draft.id);
    expect(ready.readiness.ready).toBe(true);
    expect(ready.proposal.readySince).toEqual(WEDNESDAY);

    await expectError(publishDecision(db, ada, draft.id, publish(), WEDNESDAY), 403);
    await publishDecision(db, dan, draft.id, publish(), WEDNESDAY);
    const [result] = await db.select().from(logbookOutcomes).where(eq(logbookOutcomes.entryId, draft.id));
    expect(result).toMatchObject({ result: "adopted", decidedById: dan.personId, decidedOn: "2026-11-04" });
    const decided = await state(draft.id);
    expect(decided.entry).toMatchObject({
      type: "decision",
      status: "decided",
      summary: "The tech team tries a four-day week for three months.",
      rationale: "Focus time matters.",
      body: "Focus time is scarce.",
      impact: "medium",
    });
    expect(decided.decision).toMatchObject({
      howDecided: "integrative_process",
      reversibility: "two_way",
      deciderId: dan.personId,
    });
  });

  it("needs an explanation of open objections at publish time", async () => {
    const draft = await submitted(draftInput({ feedbackGiverIds: [] }));
    await startObjectionRound(db, ada, draft.id, at("2026-11-09"));
    await postResponse(
      db,
      eve,
      draft.id,
      respond("objection", "Customers need Friday support."),
      at("2026-11-09"),
    );
    const after = at("2026-11-11");
    await expectError(publishDecision(db, dan, draft.id, publish(), after), 422, "objectionHandling");
    await publishDecision(
      db,
      dan,
      draft.id,
      publish({ objectionHandling: "Support rota covers Fridays." }),
      after,
    );
    expect((await state(draft.id)).entry.status).toBe("decided");
  });

  it("is published or rejected only on the version the decider read", async () => {
    const draft = await submitted(draftInput({ feedbackGiverIds: [] }));
    await startObjectionRound(db, ada, draft.id, at("2026-11-09"));
    const after = at("2026-11-11");
    // The decider opened the page on version 1; then the proposer changed the proposal.
    await addVersion(db, ada, draft.id, version("We try it for six months."), after);
    await expectError(publishDecision(db, dan, draft.id, publish(), after), 422, "version");
    await expectError(
      rejectProposal(db, dan, draft.id, { rationale: "Not now.", version: 1 }, after),
      422,
      "version",
    );
    expect((await state(draft.id)).entry.status).toBe("objection_round");
    await publishDecision(db, dan, draft.id, publish({ version: 2 }), after);
    expect((await state(draft.id)).entry.status).toBe("decided");
  });

  it("can only be rejected by the decider and withdrawn by the proposer", async () => {
    const first = await submitted(draftInput());
    await expectError(rejectProposal(db, ada, first.id, { rationale: "No.", version: 1 }, WEDNESDAY), 403);
    await rejectProposal(db, dan, first.id, { rationale: "Not now.", version: 1 }, WEDNESDAY);
    expect((await state(first.id)).entry).toMatchObject({ status: "rejected", rationale: "Not now." });
    await expectError(postResponse(db, amy, first.id, respond("question", "Why?"), WEDNESDAY), 403);

    const second = await submitted(draftInput());
    await expectError(withdrawProposal(db, dan, second.id, { reason: "" }, WEDNESDAY), 403);
    await withdrawProposal(db, ada, second.id, { reason: "Superseded by a team decision." }, WEDNESDAY);
    expect((await state(second.id)).entry.status).toBe("withdrawn");
  });
});

describe("a one-way proposal", () => {
  it("starts the objection round only after the feedback deadline", async () => {
    const draft = await submitted(oneWay());
    await postResponse(db, amy, draft.id, respond("feedback", "Fine."), WEDNESDAY);
    await postResponse(db, eve, draft.id, respond("feedback", "Fine."), WEDNESDAY);
    await expectError(startObjectionRound(db, ada, draft.id, WEDNESDAY), 409);
    expect(await startObjectionRound(db, ada, draft.id, at("2026-11-12"))).toBe("2026-11-17");
  });

  it("stays blocked until every consent giver gives a Go on the current version", async () => {
    const draft = await submitted(oneWay());
    await startObjectionRound(db, ada, draft.id, at("2026-11-12"));
    const afterPeriod = at("2026-11-18");

    await giveGo(db, amy, draft.id, go(1), at("2026-11-12"));
    expect((await state(draft.id, afterPeriod)).readiness.ready).toBe(false); // no answer is not a Go
    await giveGo(db, eve, draft.id, go(1), at("2026-11-12"));
    expect((await state(draft.id, afterPeriod)).readiness.ready).toBe(true);

    // A new version resets every Go.
    await addVersion(
      db,
      ada,
      draft.id,
      version("Three months, then review.", "Added a review."),
      at("2026-11-13"),
    );
    expect((await state(draft.id, afterPeriod)).readiness.ready).toBe(false);
    // A Go from a page that still showed version 1 is refused.
    await expectError(giveGo(db, amy, draft.id, go(1), at("2026-11-13")), 422, "version");
    await giveGo(db, amy, draft.id, go(2), at("2026-11-13"));
    await giveGo(db, eve, draft.id, go(2), at("2026-11-13"));

    // An objection from a consent giver blocks again; resolving it unblocks.
    const objection = await postResponse(
      db,
      eve,
      draft.id,
      respond("objection", "Payroll needs a month."),
      at("2026-11-16"),
    );
    expect((await state(draft.id, afterPeriod)).readiness.ready).toBe(false);
    await expectError(publishDecision(db, dan, draft.id, publish({ version: 2 }), afterPeriod), 409);
    await expectError(
      resolveObjection(db, amy, draft.id, { responseId: objection.id, note: null }, at("2026-11-16")),
      403,
    );
    await resolveObjection(
      db,
      eve,
      draft.id,
      { responseId: objection.id, note: "Start date moved." },
      at("2026-11-16"),
    );

    // Withdrawing a Go blocks; giving it again unblocks.
    await withdrawGo(db, amy, draft.id, at("2026-11-16"));
    expect((await state(draft.id, afterPeriod)).readiness.ready).toBe(false);
    await giveGo(db, amy, draft.id, go(2), at("2026-11-16"));

    await publishDecision(db, dan, draft.id, publish({ version: 2 }), afterPeriod);
    expect((await state(draft.id)).entry.status).toBe("decided");
  });

  it("is blocked when a consent giver loses access, until an admin replaces them", async () => {
    const draft = await submitted(oneWay());
    await startObjectionRound(db, ada, draft.id, at("2026-11-12"));
    await giveGo(db, amy, draft.id, go(1), at("2026-11-12"));
    await giveGo(db, eve, draft.id, go(1), at("2026-11-12"));
    await db.update(users).set({ role: null }).where(eq(users.id, eve.personId));
    const after = at("2026-11-18");
    const blocked = await state(draft.id, after);
    expect(blocked.readiness.criteria.find((c) => c.key === "consent_access")?.ok).toBe(false);

    await expectError(
      replaceConsentGiver(
        db,
        ada,
        draft.id,
        { personId: eve.personId, replacementId: dan.personId, reason: "Left the organization" },
        after,
      ),
      403,
    );
    await replaceConsentGiver(
      db,
      amy,
      draft.id,
      { personId: eve.personId, replacementId: dan.personId, reason: "Eve left." },
      after,
    );
    await giveGo(db, dan, draft.id, go(1), after);
    expect((await state(draft.id, after)).readiness.ready).toBe(true);

    const removal = (await getEntryHistory(db, draft.id)).events.find(
      (e) => e.action === "proposal.participant_removed",
    );
    expect(removal?.details).toMatchObject({
      person: "Eve",
      role: "consent_giver",
      replacement: "Dan",
      reason: "Eve left.",
    });
  });

  it("becomes ready when the objection deadline passes, through the worker", async () => {
    const draft = await submitted(oneWay());
    await startObjectionRound(db, ada, draft.id, at("2026-11-12")); // deadline 2026-11-17
    await giveGo(db, amy, draft.id, go(1), at("2026-11-12"));
    await giveGo(db, eve, draft.id, go(1), at("2026-11-12"));
    expect((await state(draft.id)).proposal.readySince).toBeNull();

    // 23:30 in Amsterdam on the deadline: not passed yet.
    expect(await refreshReadiness(db, new Date("2026-11-17T22:30:00Z"))).toBe(0);
    const passed = new Date("2026-11-17T23:05:00Z");
    expect(await refreshReadiness(db, passed)).toBe(1);
    expect((await state(draft.id)).proposal.readySince).toEqual(passed);
    expect(await refreshReadiness(db, at("2026-11-18"))).toBe(0);
    expect((await getMyTasks(db, dan.personId, at("2026-11-18"))).map((t) => t.kind)).toEqual(["decide"]);
  });
});

describe("type changes", () => {
  it("send a two-way proposal in the objection round back to feedback as one-way, with at least 5 working days", async () => {
    const draft = await submitted(draftInput());
    await postResponse(db, amy, draft.id, respond("feedback", "OK"), WEDNESDAY);
    await startObjectionRound(db, ada, draft.id, WEDNESDAY);
    await expectError(
      changeReversibility(db, ada, draft.id, toOneWay([]), WEDNESDAY),
      422,
      "consentGiverIds",
    );
    await changeReversibility(
      db,
      ada,
      draft.id,
      toOneWay([amy.personId], "Employment contracts change."),
      WEDNESDAY,
    );
    const changed = await state(draft.id);
    expect(changed.entry.status).toBe("feedback");
    expect(changed.decision).toMatchObject({
      reversibility: "one_way",
      reversibilityReason: "Employment contracts change.",
    });
    expect(changed.proposal).toMatchObject({
      feedbackDeadline: "2026-11-11",
      objectionPeriodDays: 3,
      objectionDeadline: null,
    });
  });

  it("do not count Gos given under two-way rules as one-way consent", async () => {
    const draft = await submitted(draftInput());
    await postResponse(db, amy, draft.id, respond("feedback", "OK"), WEDNESDAY);
    await startObjectionRound(db, ada, draft.id, WEDNESDAY);
    await giveGo(db, amy, draft.id, go(1), WEDNESDAY);
    await changeReversibility(db, ada, draft.id, toOneWay([amy.personId]), at("2026-11-05"));
    // Back in feedback until 2026-11-12 (5 working days from the change).
    await startObjectionRound(db, ada, draft.id, at("2026-11-13"));
    const after = at("2026-11-19");
    expect((await state(draft.id, after)).readiness.ready).toBe(false);
    await giveGo(db, amy, draft.id, go(1), at("2026-11-13"));
    expect((await state(draft.id, after)).readiness.ready).toBe(true);
  });

  it("turn consent givers into feedback givers when a one-way proposal becomes two-way, but only in the feedback phase", async () => {
    const draft = await submitted(oneWay());
    const toTwoWay: ChangeReversibilityInput = {
      to: "two_way",
      reason: "Easy to undo after all.",
      reversibilityReason: "",
      consentGiverIds: [],
      personalDataConfirmed: true,
    };
    await changeReversibility(db, ada, draft.id, toTwoWay, WEDNESDAY);
    const changed = await state(draft.id);
    expect(changed.snapshot.participants.map((p) => p.role).sort()).toEqual([
      "feedback_giver",
      "feedback_giver",
    ]);

    const other = await submitted(oneWay());
    await startObjectionRound(db, ada, other.id, at("2026-11-12"));
    await expectError(changeReversibility(db, ada, other.id, toTwoWay, at("2026-11-12")), 403);
  });
});

describe("people", () => {
  it("follow the removal rules for consent givers", async () => {
    const draft = await submitted(oneWay());
    const remove = (personId: string, reason: string | null = null) =>
      ({ personId, role: "consent_giver", reason }) as const;
    // Feedback phase: the proposer can remove one, but not the last.
    await removeParticipant(db, ada, draft.id, remove(eve.personId), WEDNESDAY);
    await expectError(removeParticipant(db, ada, draft.id, remove(amy.personId), WEDNESDAY), 422, "personId");
    await addParticipant(db, ada, draft.id, { personId: eve.personId, role: "consent_giver" }, WEDNESDAY);

    // Objection round: only the decider, with a reason; not while an objection is open, except an admin.
    await startObjectionRound(db, ada, draft.id, at("2026-11-12"));
    await postResponse(db, eve, draft.id, respond("objection", "No."), at("2026-11-12"));
    await expectError(removeParticipant(db, ada, draft.id, remove(amy.personId), at("2026-11-12")), 403);
    await expectError(
      removeParticipant(db, dan, draft.id, remove(amy.personId), at("2026-11-12")),
      422,
      "reason",
    );
    await expectError(
      removeParticipant(db, dan, draft.id, remove(eve.personId, "Blocking"), at("2026-11-12")),
      422,
      "personId",
    );
    await removeParticipant(
      db,
      amy,
      draft.id,
      remove(eve.personId, "Admin decision after a facilitated meeting."),
      at("2026-11-12"),
    );
    const removed = await db
      .select()
      .from(logbookParticipants)
      .where(and(eq(logbookParticipants.entryId, draft.id), eq(logbookParticipants.userId, eve.personId)));
    expect(removed.every((row) => row.removedAt !== null)).toBe(true);
  });

  it("lets the proposer change the decider in feedback, afterwards only an admin with a reason", async () => {
    const draft = await submitted(draftInput({ feedbackGiverIds: [] }));
    await changeDecider(db, ada, draft.id, { deciderId: amy.personId, reason: null }, WEDNESDAY);
    await startObjectionRound(db, ada, draft.id, at("2026-11-09"));
    await expectError(
      changeDecider(db, ada, draft.id, { deciderId: dan.personId, reason: null }, at("2026-11-09")),
      403,
    );
    await expectError(
      changeDecider(db, amy, draft.id, { deciderId: dan.personId, reason: null }, at("2026-11-09")),
      422,
      "reason",
    );
    await changeDecider(
      db,
      amy,
      draft.id,
      { deciderId: dan.personId, reason: "Amy is on leave." },
      at("2026-11-09"),
    );
    expect((await state(draft.id)).decision.deciderId).toBe(dan.personId);
  });

  it("offer only the people the rules allow on the proposal page", async () => {
    const { id } = await submitted(oneWay()); // Amy and Eve give consent, Dan decides
    const names = new Map([
      [ada.personId, "Ada"],
      [dan.personId, "Dan"],
      [amy.personId, "Amy"],
      [eve.personId, "Eve"],
    ]);
    const named = (ids: string[]) => ids.map((personId) => names.get(personId)).sort();

    const byProposer = (await getProposalView(db, id, ada, WEDNESDAY))!;
    expect(named(byProposer.choices.consentGivers)).toEqual(["Dan"]);
    expect(named(byProposer.choices.feedbackGivers)).toEqual(["Amy", "Dan", "Eve"]); // never the proposer
    expect(named(byProposer.choices.deciders)).toEqual(["Ada", "Amy", "Eve"]);
    expect(byProposer.participants.every((p) => p.replacements.length === 0)).toBe(true); // only admins replace

    const byAdmin = (await getProposalView(db, id, amy, WEDNESDAY))!;
    expect(new Map(byAdmin.participants.map((p) => [p.person.name, named(p.replacements)]))).toEqual(
      new Map([
        ["Amy", ["Dan"]],
        ["Eve", ["Dan"]],
      ]),
    );
    expect(byAdmin.choices.consentGivers).toEqual([]); // the proposer manages participants
  });
});

describe("questions, deadlines and versions", () => {
  it("keeps the answers of several proposals apart in My tasks", async () => {
    const asked = await submitted(draftInput());
    const quiet = await submitted(draftInput());
    await postResponse(db, amy, asked.id, respond("question", "Which day off?"), WEDNESDAY);
    const questions = (await getMyTasks(db, ada.personId, WEDNESDAY)).filter((t) => t.kind === "questions");
    expect(questions.map((t) => [t.key, t.count])).toEqual([[`${asked.id}:questions`, 1]]);
    const loaded = await loadProposals(db, [quiet.id, asked.id, "00000000-0000-4000-8000-000000000000"]);
    expect([...loaded.keys()].sort()).toEqual([asked.id, quiet.id].sort());
    expect(loaded.get(asked.id)).toEqual(await loadProposal(db, asked.id));
    expect(loaded.get(quiet.id)).toEqual(await loadProposal(db, quiet.id));
  });

  it("lets the proposer answer each question once", async () => {
    const draft = await submitted(draftInput());
    const question = await postResponse(db, amy, draft.id, respond("question", "Which day off?"), WEDNESDAY);
    await expectError(
      answerQuestion(db, amy, draft.id, { questionId: question.id, text: "Friday" }, WEDNESDAY),
      403,
    );
    expect((await getMyTasks(db, ada.personId, WEDNESDAY)).map((t) => [t.kind, t.count])).toContainEqual([
      "questions",
      1,
    ]);
    await answerQuestion(db, ada, draft.id, { questionId: question.id, text: "Friday." }, WEDNESDAY);
    await expectError(
      answerQuestion(db, ada, draft.id, { questionId: question.id, text: "Monday." }, WEDNESDAY),
      422,
      "questionId",
    );
  });

  it("extends deadlines but never shortens them", async () => {
    const draft = await submitted(draftInput());
    await expectError(
      extendDeadline(db, ada, draft.id, { phase: "feedback", deadline: "2026-11-05" }, WEDNESDAY),
      422,
      "deadline",
    );
    await extendDeadline(db, ada, draft.id, { phase: "feedback", deadline: "2026-11-10" }, WEDNESDAY);
    expect((await state(draft.id)).proposal.feedbackDeadline).toBe("2026-11-10");
    await expectError(
      extendDeadline(db, ada, draft.id, { phase: "objection", deadline: "2026-11-20" }, WEDNESDAY),
      403,
    );
  });

  it("keeps every version and confirms personal data for each", async () => {
    const draft = await submitted(draftInput());
    await addVersion(db, ada, draft.id, version("v2"), WEDNESDAY);
    await expectError(addVersion(db, amy, draft.id, version("v3"), WEDNESDAY), 403);
    const versions = await db
      .select()
      .from(logbookVersions)
      .where(eq(logbookVersions.entryId, draft.id))
      .orderBy(logbookVersions.number);
    expect(versions.map((v) => [v.number, v.text, v.personalDataConfirmedAt !== null])).toEqual([
      [1, "We try a four-day week for three months.", true],
      [2, "v2", true],
    ]);
  });
});

describe("superseding", () => {
  async function decidedOneWay() {
    // Submitted Monday 2026-11-02; 5 working days later is Monday 2026-11-09.
    const draft = await submitted(oneWay({ feedbackDeadline: "2026-11-09" }), MONDAY);
    await startObjectionRound(db, ada, draft.id, at("2026-11-10"));
    await giveGo(db, amy, draft.id, go(1), at("2026-11-10"));
    await giveGo(db, eve, draft.id, go(1), at("2026-11-10"));
    await publishDecision(db, dan, draft.id, publish(), at("2026-11-16"));
    return draft;
  }

  it("replaces a one-way decision only with a one-way proposal", async () => {
    const old = await decidedOneWay();
    await expectError(
      saveDraft(db, ada, draftInput({ supersedesId: old.id }), undefined, at("2026-11-16")),
      422,
      "supersedesId",
    );
    const record = decisionInputSchema.parse({
      type: "decision",
      impact: "medium",
      reversibility: "two_way",
      title: "Record",
      teamId: techId,
      summary: "s",
      decisionText: "d",
      rationale: "r",
      deciderId: dan.personId,
      howDecided: "other",
      decidedOn: "2026-11-16",
      supersedesId: old.id,
      personalDataConfirmed: true,
    });
    await expectError(logDecision(db, ada, record, at("2026-11-16")), 422, "supersedesId");

    const replacement = await submitted(
      oneWay({ supersedesId: old.id, feedbackDeadline: "2026-11-23" }),
      at("2026-11-16"),
    );
    // It cannot become two-way while it replaces a one-way decision.
    await expectError(
      changeReversibility(
        db,
        ada,
        replacement.id,
        { to: "two_way", reason: "Easier", reversibilityReason: "", consentGiverIds: [] },
        at("2026-11-16"),
      ),
      422,
      "supersedesId",
    );
    await startObjectionRound(db, ada, replacement.id, at("2026-11-24"));
    await giveGo(db, amy, replacement.id, go(1), at("2026-11-24"));
    await giveGo(db, eve, replacement.id, go(1), at("2026-11-24"));
    await publishDecision(db, dan, replacement.id, publish(), at("2026-11-30"));
    expect((await state(old.id)).entry).toMatchObject({ status: "decided", supersededById: replacement.id });
  });
});

describe("no deletion", () => {
  it("refuses to delete responses, participants and entries of submitted proposals", async () => {
    const draft = await submitted(draftInput());
    await postResponse(db, amy, draft.id, respond("question", "?"), WEDNESDAY);
    for (const attempt of [
      db.delete(logbookResponses),
      db.delete(logbookParticipants).where(eq(logbookParticipants.entryId, draft.id)),
      db.delete(logbookEvents),
      db.delete(logbookEntries).where(eq(logbookEntries.id, draft.id)),
    ]) {
      const error = await attempt.then(
        () => undefined,
        (caught: unknown) => caught as { cause?: { code?: string } },
      );
      expect(error?.cause?.code).toBe("23001");
    }
    await expectError(discardDraft(db, ada, draft.id), 404);
  });
});
