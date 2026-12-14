import { and, eq, isNull } from "drizzle-orm";
import { SUMMARY_MAX, type EntryRef } from "@hub/shared/api/logbook";
import type {
  ChangeReversibilityInput,
  ProposalDraftInput,
  PublishInput,
  ResponseInput,
  SubmissionGap,
  VersionInput,
} from "@hub/shared/api/proposals";
import type { Db, DbOrTx, Tx } from "../../db/client";
import {
  logbookDecisions,
  logbookEntries,
  logbookEntryTags,
  logbookEntryTeams,
  logbookOutcomes,
  logbookParticipants,
  logbookProposals,
  logbookRelations,
  logbookResponses,
  logbookVersions,
} from "./schema";
import { AppError, conflict, forbidden, notFound, validationError } from "../../http/errors";
import { addWorkingDays, dateIn } from "./calendar";
import {
  assertActiveTags,
  assertOwnerTeam,
  assertPeopleWithAccess,
  assertPublishedEntries,
  assertSupersedable,
  assertTeams,
  invalid,
  markSuperseded,
  refreshSearchText,
  setAffectedTeams,
  setRelations,
  setTags,
} from "./entries";
import { recordEvent, type EventAction } from "./events";
import {
  consentGiverReplacement,
  deadlineExtension,
  deciderChange,
  defaultFeedbackDeadline,
  mayBeFeedbackGiver,
  mayGiveConsent,
  MINIMUM_PERIODS,
  minimumFeedbackDeadline,
  nextReadySince,
  objectionHandlingRequired,
  objectionResolution,
  participantAddition,
  participantRemoval,
  permissions,
  questionAnswer,
  readiness,
  type Actor,
  type Check,
} from "./rules";
import { getProcessSettings } from "./settings";
import { loadProposal, type LoadedProposal } from "./snapshot";
import { clipText } from "./text";

/*
 * The process module: the only code that changes a proposal's status. Every
 * command locks the proposal, checks the rules, writes, and records its event
 * in one transaction; then `ready_since` follows the publish criteria. Drafts
 * are private and leave no events until they are submitted.
 */

interface EffectEvent {
  action: EventAction;
  payload?: Record<string, unknown>;
}

interface Effects<T> {
  event: EffectEvent | EffectEvent[];
  /** The text the search reads changed. */
  searchText?: boolean;
  /** Readiness counts anew (a new decider). */
  restartReadiness?: boolean;
  result?: T;
}

/** Runs a command on a locked proposal, then records its events, the search text and `ready_since`. */
async function withProposal<T = void>(
  db: Db,
  actor: Actor,
  entryId: string,
  now: Date,
  run: (tx: Tx, loaded: LoadedProposal) => Promise<Effects<T>>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const loaded = await loadProposal(tx, entryId, { lock: true });
    if (!loaded) throw notFound("This proposal does not exist");
    const effects = await run(tx, loaded);
    for (const event of [effects.event].flat())
      await recordEvent(tx, { actorId: actor.personId, entryId, ...event });
    if (effects.searchText) await refreshSearchText(tx, entryId);
    const after = await loadProposal(tx, entryId);
    if (!after) throw new Error("A proposal disappeared during a write");
    await settle(tx, after, now, effects.restartReadiness);
    return effects.result as T;
  });
}

/** Keeps `ready_since` in step with the publish criteria. Returns whether it changed. */
async function settle(tx: Tx, after: LoadedProposal, now: Date, restart = false): Promise<boolean> {
  const before = after.proposal.readySince;
  const next = nextReadySince(after.snapshot, before, now, restart);
  if (next.readySince?.getTime() === before?.getTime()) return false;
  await tx
    .update(logbookProposals)
    .set({ readySince: next.readySince })
    .where(eq(logbookProposals.entryId, after.entry.id));
  return true;
}

/**
 * The worker runs this every few minutes: proposals in the objection round
 * become ready as their deadline passes, or stop being ready when someone
 * loses access. Returns how many changed.
 */
export async function refreshReadiness(db: Db, now = new Date()): Promise<number> {
  const open = await db
    .select({ id: logbookEntries.id })
    .from(logbookEntries)
    .innerJoin(logbookProposals, eq(logbookProposals.entryId, logbookEntries.id))
    .where(eq(logbookEntries.status, "objection_round"));
  let changed = 0;
  for (const { id } of open) {
    const didChange = await db.transaction(async (tx) => {
      const loaded = await loadProposal(tx, id, { lock: true });
      // The status may have changed since the list was read.
      if (!loaded || loaded.entry.status !== "objection_round") return false;
      return settle(tx, loaded, now);
    });
    if (didChange) changed += 1;
  }
  return changed;
}

function allow(allowed: boolean, message: string) {
  if (!allowed) throw forbidden(message);
}

/** Throws the reason of a failed check: on its input field if it names one, otherwise as forbidden. */
function enforce(check: Check) {
  if (check.ok) return;
  const message = check.reason ?? "This is not possible now";
  throw check.field ? invalid(check.field, message) : forbidden(message);
}

const later = (a: string, b: string) => (a > b ? a : b);

/** A Go or a decision counts only for the version the person read. */
function assertReadVersion(loaded: LoadedProposal, version: number, then: string) {
  const current = loaded.proposal.currentVersion;
  if (version !== current)
    throw invalid(
      "version",
      `Version ${current} was added after you opened the page. Reload the page and read it, then ${then}.`,
    );
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

async function validateDraftReferences(tx: Tx, actor: Actor, input: ProposalDraftInput) {
  await assertOwnerTeam(tx, actor, input.teamId);
  await assertActiveTags(tx, input.tagIds);
  if (input.deciderId) await assertPeopleWithAccess(tx, "deciderId", [input.deciderId]);
  const consentGiverIds = input.reversibility === "one_way" ? input.consentGiverIds : [];
  await assertPeopleWithAccess(tx, "consentGiverIds", consentGiverIds);
  await assertPeopleWithAccess(tx, "feedbackGiverIds", input.feedbackGiverIds);
  const refused = consentGiverIds.map((id) => mayGiveConsent(actor.personId, id)).find((check) => !check.ok);
  if (refused) throw invalid("consentGiverIds", refused.reason!);
  // The same for feedback: asking only themselves would end the feedback phase at once.
  const own = input.feedbackGiverIds
    .map((id) => mayBeFeedbackGiver(actor.personId, id))
    .find((check) => !check.ok);
  if (own) throw invalid("feedbackGiverIds", own.reason!);
  await assertTeams(tx, "affectedTeamIds", input.affectedTeamIds);
  await assertPublishedEntries(tx, "relatedIds", input.relatedIds);
  if (input.supersedesId)
    await assertSupersedable(tx, input.supersedesId, { reversibility: input.reversibility, proposal: true });
}

async function writeDraftChildren(
  tx: Tx,
  actor: Actor,
  entryId: string,
  input: ProposalDraftInput,
  now: Date,
) {
  const consentGiverIds = input.reversibility === "one_way" ? input.consentGiverIds : [];
  await tx.delete(logbookParticipants).where(eq(logbookParticipants.entryId, entryId));
  const participants = [
    ...consentGiverIds.map((userId) => ({ userId, role: "consent_giver" as const })),
    ...input.feedbackGiverIds.map((userId) => ({ userId, role: "feedback_giver" as const })),
  ];
  if (participants.length > 0) {
    await tx
      .insert(logbookParticipants)
      .values(participants.map((p) => ({ ...p, entryId, addedById: actor.personId, addedAt: now })));
  }
  await setAffectedTeams(tx, entryId, input.affectedTeamIds);
  await setTags(tx, entryId, input.tagIds);
  await setRelations(tx, entryId, input.relatedIds);
}

/** Creates a private draft, or saves changes to the actor's own draft. */
export async function saveDraft(
  db: Db,
  actor: Actor,
  input: ProposalDraftInput,
  draftId?: string,
  now = new Date(),
): Promise<EntryRef> {
  return db.transaction(async (tx) => {
    await validateDraftReferences(tx, actor, input);
    const { periods, timeZone } = await getProcessSettings(tx);
    const feedbackDeadline =
      input.feedbackDeadline ?? defaultFeedbackDeadline(input.reversibility, periods, dateIn(now, timeZone));
    const entryValues = {
      title: input.title,
      // Questions may be longer than a summary.
      summary: input.summary ?? clipText(input.question, SUMMARY_MAX),
      body: input.body,
      impact: input.impact,
      teamId: input.teamId,
      links: input.links,
      supersedesId: input.supersedesId,
      updatedAt: now,
    };
    const decisionValues = {
      reversibility: input.reversibility,
      reversibilityReason: input.reversibility === "one_way" ? input.reversibilityReason || null : null,
      deciderId: input.deciderId ?? actor.personId,
      howDecided: "integrative_process" as const,
      reviewDate: input.reviewDate,
      updatedAt: now,
    };
    const proposalValues = {
      question: input.question,
      feedbackDeadline,
      objectionPeriodDays: input.objectionPeriodDays,
      updatedAt: now,
    };

    if (draftId) {
      const [current] = await tx
        .select()
        .from(logbookEntries)
        .where(eq(logbookEntries.id, draftId))
        .for("update");
      const [isProposal] = current
        ? await tx
            .select({ id: logbookProposals.entryId })
            .from(logbookProposals)
            .where(eq(logbookProposals.entryId, draftId))
        : [];
      if (!current || !isProposal || (current.status === "draft" && current.authorId !== actor.personId))
        throw notFound("This draft does not exist");
      if (current.status !== "draft") throw conflict("A submitted proposal changes through new versions");
      await tx.update(logbookEntries).set(entryValues).where(eq(logbookEntries.id, draftId));
      await tx.update(logbookDecisions).set(decisionValues).where(eq(logbookDecisions.entryId, draftId));
      await tx.update(logbookProposals).set(proposalValues).where(eq(logbookProposals.entryId, draftId));
      await tx
        .update(logbookVersions)
        .set({ text: input.proposalText })
        .where(and(eq(logbookVersions.entryId, draftId), eq(logbookVersions.number, 1)));
      await writeDraftChildren(tx, actor, draftId, input, now);
      return { id: current.id, number: current.number };
    }

    const [created] = await tx
      .insert(logbookEntries)
      .values({ ...entryValues, type: "decision", status: "draft", authorId: actor.personId, createdAt: now })
      .returning({ id: logbookEntries.id, number: logbookEntries.number });
    const entry = created!;
    await tx.insert(logbookDecisions).values({ ...decisionValues, entryId: entry.id });
    await tx.insert(logbookProposals).values({ ...proposalValues, entryId: entry.id, currentVersion: 1 });
    await tx.insert(logbookVersions).values({
      entryId: entry.id,
      number: 1,
      text: input.proposalText,
      createdById: actor.personId,
      createdAt: now,
    });
    await writeDraftChildren(tx, actor, entry.id, input, now);
    return entry;
  });
}

/** Deletes an unsubmitted draft: the only deletion the Logbook allows. */
export async function discardDraft(db: Db, actor: Actor, entryId: string) {
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(logbookEntries)
      .where(eq(logbookEntries.id, entryId))
      .for("update");
    const [isProposal] = current
      ? await tx
          .select({ id: logbookProposals.entryId })
          .from(logbookProposals)
          .where(eq(logbookProposals.entryId, entryId))
      : [];
    if (!current || !isProposal || current.status !== "draft" || current.authorId !== actor.personId)
      throw notFound("This draft does not exist");
    await tx.delete(logbookEntryTeams).where(eq(logbookEntryTeams.entryId, entryId));
    await tx.delete(logbookEntryTags).where(eq(logbookEntryTags.entryId, entryId));
    await tx.delete(logbookRelations).where(eq(logbookRelations.entryId, entryId));
    await tx.delete(logbookParticipants).where(eq(logbookParticipants.entryId, entryId));
    await tx.delete(logbookVersions).where(eq(logbookVersions.entryId, entryId));
    await tx.delete(logbookProposals).where(eq(logbookProposals.entryId, entryId));
    await tx.delete(logbookDecisions).where(eq(logbookDecisions.entryId, entryId));
    await tx.delete(logbookEntries).where(eq(logbookEntries.id, entryId));
  });
}

/** What keeps a draft from being submitted, by field, with a message. */
export async function submissionGaps(
  db: DbOrTx,
  loaded: LoadedProposal,
  now: Date,
): Promise<Partial<Record<SubmissionGap, string>>> {
  const { proposal: p, decision: d, entry: e, snapshot: s } = loaded;
  const gaps: Partial<Record<SubmissionGap, string>> = {};
  const [version] = await db
    .select({ text: logbookVersions.text })
    .from(logbookVersions)
    .where(and(eq(logbookVersions.entryId, p.entryId), eq(logbookVersions.number, 1)));
  if (!e.body.trim()) gaps.body = "Describe the context: why this matters now";
  if (!version?.text.trim()) gaps.proposalText = "Write the proposal";
  if (!e.impact) gaps.impact = "Choose the impact";
  if (!s.deciderHasAccess) gaps.deciderId = "Choose a decider who has access";
  if (s.reversibility === "one_way") {
    if (!d.reversibilityReason?.trim())
      gaps.reversibilityReason = "Explain why the decision is hard to reverse";
    const givers = s.participants.filter((x) => x.role === "consent_giver");
    if (givers.length === 0) gaps.consentGiverIds = "A one-way proposal needs at least one consent giver";
    else if (givers.some((x) => !x.hasAccess)) gaps.consentGiverAccess = "Every consent giver needs access";
  }
  const minimum = minimumFeedbackDeadline(s.reversibility, dateIn(now, s.timeZone));
  if (p.feedbackDeadline < minimum)
    gaps.feedbackDeadline = `The feedback deadline must be ${minimum} or later`;
  if (p.objectionPeriodDays < MINIMUM_PERIODS[s.reversibility].objection)
    gaps.objectionPeriodDays = `At least ${MINIMUM_PERIODS[s.reversibility].objection} working days`;
  return gaps;
}

/** Submits a draft: the feedback phase starts and everyone with access can see it. */
export async function submitProposal(db: Db, actor: Actor, entryId: string, now = new Date()) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    if (loaded.entry.status === "draft" && loaded.entry.authorId !== actor.personId)
      throw notFound("This proposal does not exist");
    allow(permissions(loaded.snapshot, actor, now).submit, "Only the proposer can submit a draft");
    const gaps = await submissionGaps(tx, loaded, now);
    if (loaded.entry.supersedesId) {
      await assertSupersedable(tx, loaded.entry.supersedesId, {
        reversibility: loaded.snapshot.reversibility,
        proposal: true,
      }).catch((error: unknown) => {
        if (error instanceof AppError && error.fields?.supersedesId)
          gaps.supersedesId = error.fields.supersedesId;
        else throw error;
      });
    }
    if (Object.keys(gaps).length > 0) throw validationError(gaps, "The proposal is not complete yet");

    await tx
      .update(logbookEntries)
      .set({
        status: "feedback",
        submittedAt: now,
        publishedAt: now,
        personalDataConfirmedAt: now,
        updatedAt: now,
      })
      .where(eq(logbookEntries.id, entryId));
    await tx
      .update(logbookVersions)
      .set({ personalDataConfirmedAt: now })
      .where(eq(logbookVersions.id, loaded.currentVersionId));
    return {
      event: {
        action: "proposal.submitted",
        payload: {
          reversibility: loaded.snapshot.reversibility,
          feedbackDeadline: loaded.proposal.feedbackDeadline,
        },
      },
      searchText: true,
    };
  });
}

// ---------------------------------------------------------------------------
// Versions and responses
// ---------------------------------------------------------------------------

/** A new version of the proposal text. For one-way, every earlier Go must be given again. */
export async function addVersion(
  db: Db,
  actor: Actor,
  entryId: string,
  input: VersionInput,
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    allow(
      permissions(loaded.snapshot, actor, now).newVersion,
      "Only the proposer adds versions while the proposal is open",
    );
    const number = loaded.proposal.currentVersion + 1;
    await tx.insert(logbookVersions).values({
      entryId,
      number,
      text: input.proposalText,
      changeNote: input.changeNote,
      createdById: actor.personId,
      personalDataConfirmedAt: now,
      createdAt: now,
    });
    await tx
      .update(logbookProposals)
      .set({ currentVersion: number, updatedAt: now })
      .where(eq(logbookProposals.entryId, entryId));
    await tx.update(logbookEntries).set({ updatedAt: now }).where(eq(logbookEntries.id, entryId));
    return {
      event: { action: "proposal.version_added", payload: { version: number } },
      searchText: true,
      result: number,
    };
  });
}

const RESPONSE_EVENTS = {
  question: "proposal.question_asked",
  feedback: "proposal.feedback_given",
  objection: "proposal.objection_raised",
} as const;

/** A question, feedback or objection on the current version. */
export async function postResponse(
  db: Db,
  actor: Actor,
  entryId: string,
  input: ResponseInput,
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    const p = permissions(loaded.snapshot, actor, now);
    const allowed = { question: p.ask, feedback: p.giveFeedback, objection: p.object }[input.kind];
    const message = {
      question: "Questions are possible while the proposal is open",
      feedback: "Feedback is possible in the feedback phase",
      objection: "Objections are possible in the objection round",
    }[input.kind];
    allow(allowed, message);
    const [created] = await tx
      .insert(logbookResponses)
      .values({
        entryId,
        userId: actor.personId,
        kind: input.kind,
        versionId: loaded.currentVersionId,
        text: input.text,
        personalDataConfirmedAt: now,
        createdAt: now,
      })
      .returning({ id: logbookResponses.id });
    await tx.update(logbookEntries).set({ updatedAt: now }).where(eq(logbookEntries.id, entryId));
    return {
      event: { action: RESPONSE_EVENTS[input.kind], payload: { responseId: created!.id } },
      result: created!,
    };
  });
}

export async function answerQuestion(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { questionId: string; text: string },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    enforce(questionAnswer(loaded.snapshot, actor, now, input.questionId));
    await tx.insert(logbookResponses).values({
      entryId,
      userId: actor.personId,
      kind: "answer",
      versionId: loaded.currentVersionId,
      text: input.text,
      parentId: input.questionId,
      personalDataConfirmedAt: now,
      createdAt: now,
    });
    return { event: { action: "proposal.question_answered", payload: { questionId: input.questionId } } };
  });
}

/**
 * A Go on the version the person read (one-way: consent givers; two-way:
 * requested people). If a newer version was added meanwhile, it is refused.
 */
export async function giveGo(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { text: string | null; version: number },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    allow(permissions(loaded.snapshot, actor, now).go, "You cannot give a Go on this proposal now");
    assertReadVersion(loaded, input.version, "give your Go");
    await tx.insert(logbookResponses).values({
      entryId,
      userId: actor.personId,
      kind: "go",
      versionId: loaded.currentVersionId,
      text: input.text ?? "",
      personalDataConfirmedAt: input.text ? now : null,
      createdAt: now,
    });
    return { event: { action: "proposal.go_given", payload: { version: loaded.proposal.currentVersion } } };
  });
}

/** Withdraws the actor's Go; allowed until the decision. */
export async function withdrawGo(db: Db, actor: Actor, entryId: string, now = new Date()) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    allow(permissions(loaded.snapshot, actor, now).withdrawGo, "There is no Go to withdraw");
    await tx
      .update(logbookResponses)
      .set({ withdrawnAt: now })
      .where(
        and(
          eq(logbookResponses.entryId, entryId),
          eq(logbookResponses.userId, actor.personId),
          eq(logbookResponses.kind, "go"),
          isNull(logbookResponses.withdrawnAt),
        ),
      );
    return { event: { action: "proposal.go_withdrawn" } };
  });
}

/** The objector marks their objection resolved. */
export async function resolveObjection(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { responseId: string; note: string | null },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    enforce(objectionResolution(loaded.snapshot, actor, input.responseId));
    await tx
      .update(logbookResponses)
      .set({ resolvedAt: now, resolvedById: actor.personId, resolutionNote: input.note })
      .where(eq(logbookResponses.id, input.responseId));
    return { event: { action: "proposal.objection_resolved", payload: { responseId: input.responseId } } };
  });
}

// ---------------------------------------------------------------------------
// Phases and deadlines
// ---------------------------------------------------------------------------

/** The objection deadline is set now, from the period in working days. */
export async function startObjectionRound(db: Db, actor: Actor, entryId: string, now = new Date()) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    const check = permissions(loaded.snapshot, actor, now).startObjectionRound;
    if (!check.ok) {
      const message = check.reason ?? "Not possible now";
      throw actor.personId === loaded.snapshot.proposerId ? conflict(message) : forbidden(message);
    }
    const objectionDeadline = addWorkingDays(
      dateIn(now, loaded.snapshot.timeZone),
      loaded.proposal.objectionPeriodDays,
    );
    await tx
      .update(logbookEntries)
      .set({ status: "objection_round", updatedAt: now })
      .where(eq(logbookEntries.id, entryId));
    await tx
      .update(logbookProposals)
      .set({ objectionRoundStartedAt: now, objectionDeadline, updatedAt: now })
      .where(eq(logbookProposals.entryId, entryId));
    return {
      event: { action: "proposal.objection_round_started", payload: { objectionDeadline } },
      result: objectionDeadline,
    };
  });
}

/** Deadlines can be extended, never shortened. */
export async function extendDeadline(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { phase: "feedback" | "objection"; deadline: string },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    enforce(deadlineExtension(loaded.snapshot, actor, now, input));
    const deadline =
      input.phase === "feedback"
        ? { feedbackDeadline: input.deadline }
        : { objectionDeadline: input.deadline };
    await tx
      .update(logbookProposals)
      .set({ ...deadline, updatedAt: now })
      .where(eq(logbookProposals.entryId, entryId));
    const from =
      input.phase === "feedback" ? loaded.proposal.feedbackDeadline : loaded.proposal.objectionDeadline;
    return {
      event: {
        action: "proposal.deadline_extended",
        payload: { phase: input.phase, from, to: input.deadline },
      },
    };
  });
}

/**
 * Two-way to one-way is allowed until the decision and needs consent givers;
 * during the objection round the proposal returns to feedback with at least
 * the one-way minimum. Every Go given before counts no more. One-way to
 * two-way only in the feedback phase; consent givers become feedback givers.
 */
export async function changeReversibility(
  db: Db,
  actor: Actor,
  entryId: string,
  input: Omit<ChangeReversibilityInput, "personalDataConfirmed">,
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    const { snapshot: s, proposal: p } = loaded;
    allow(permissions(s, actor, now).changeReversibility, "Two-way or one-way cannot be changed now");
    if (input.to === s.reversibility)
      throw invalid("to", `The proposal is already ${input.to === "one_way" ? "one-way" : "two-way"}`);
    // A one-way decision can only be replaced through a one-way proposal.
    if (loaded.entry.supersedesId)
      await assertSupersedable(tx, loaded.entry.supersedesId, { reversibility: input.to, proposal: true });
    const today = dateIn(now, s.timeZone);

    if (input.to === "one_way") {
      if (!input.reversibilityReason)
        throw invalid("reversibilityReason", "Explain why the decision is hard to reverse");
      const existing = s.participants.filter((x) => x.role === "consent_giver").map((x) => x.personId);
      const added = input.consentGiverIds.filter((id) => !existing.includes(id));
      if (existing.length + added.length === 0)
        throw invalid("consentGiverIds", "A one-way proposal needs at least one consent giver");
      const refused = added.map((id) => mayGiveConsent(s.proposerId, id)).find((check) => !check.ok);
      if (refused) throw invalid("consentGiverIds", refused.reason!);
      await assertPeopleWithAccess(tx, "consentGiverIds", added);
      if (added.length > 0) {
        await tx.insert(logbookParticipants).values(
          added.map((userId) => ({
            entryId,
            userId,
            role: "consent_giver" as const,
            addedById: actor.personId,
            addedAt: now,
          })),
        );
      }
      const minimumFrom = s.status === "objection_round" ? today : (s.submittedOn ?? today);
      const feedbackDeadline = later(
        p.feedbackDeadline,
        addWorkingDays(minimumFrom, MINIMUM_PERIODS.one_way.feedback),
      );
      await tx
        .update(logbookDecisions)
        .set({ reversibility: "one_way", reversibilityReason: input.reversibilityReason, updatedAt: now })
        .where(eq(logbookDecisions.entryId, entryId));
      await tx
        .update(logbookProposals)
        .set({
          feedbackDeadline,
          objectionPeriodDays: Math.max(p.objectionPeriodDays, MINIMUM_PERIODS.one_way.objection),
          objectionRoundStartedAt: null,
          objectionDeadline: null,
          // Gos given under two-way rules are not binding consent.
          goResetAt: now,
          updatedAt: now,
        })
        .where(eq(logbookProposals.entryId, entryId));
      if (s.status === "objection_round") {
        await tx
          .update(logbookEntries)
          .set({ status: "feedback", updatedAt: now })
          .where(eq(logbookEntries.id, entryId));
      }
    } else {
      const givers = s.participants.filter((x) => x.role === "consent_giver").map((x) => x.personId);
      if (givers.length > 0) {
        await tx
          .update(logbookParticipants)
          .set({ removedAt: now, removedById: actor.personId, removalReason: "Changed to two-way" })
          .where(
            and(
              eq(logbookParticipants.entryId, entryId),
              eq(logbookParticipants.role, "consent_giver"),
              isNull(logbookParticipants.removedAt),
            ),
          );
        const feedbackGivers = s.participants
          .filter((x) => x.role === "feedback_giver")
          .map((x) => x.personId);
        const toAdd = givers.filter((id) => !feedbackGivers.includes(id));
        if (toAdd.length > 0) {
          await tx.insert(logbookParticipants).values(
            toAdd.map((userId) => ({
              entryId,
              userId,
              role: "feedback_giver" as const,
              addedById: actor.personId,
              addedAt: now,
            })),
          );
        }
      }
      await tx
        .update(logbookDecisions)
        .set({ reversibility: "two_way", reversibilityReason: null, updatedAt: now })
        .where(eq(logbookDecisions.entryId, entryId));
      await tx.update(logbookProposals).set({ updatedAt: now }).where(eq(logbookProposals.entryId, entryId));
    }
    return {
      event: {
        action: "proposal.type_changed",
        payload: {
          from: s.reversibility,
          to: input.to,
          reason: input.reason,
          backToFeedback: s.status === "objection_round",
        },
      },
    };
  });
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export async function addParticipant(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { personId: string; role: "consent_giver" | "feedback_giver" },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    enforce(participantAddition(loaded.snapshot, actor, now, input));
    await assertPeopleWithAccess(tx, "personId", [input.personId]);
    await tx.insert(logbookParticipants).values({
      entryId,
      userId: input.personId,
      role: input.role,
      addedById: actor.personId,
      addedAt: now,
    });
    return {
      event: {
        action: "proposal.participant_added",
        payload: { personId: input.personId, role: input.role },
      },
    };
  });
}

/** Removes a listed person, following `participantRemoval`. */
export async function removeParticipant(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { personId: string; role: "consent_giver" | "feedback_giver"; reason: string | null },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    const check = participantRemoval(loaded.snapshot, actor, now, input);
    enforce(check);
    if (check.reasonRequired && !input.reason) throw invalid("reason", "Give a reason");
    await tx
      .update(logbookParticipants)
      .set({ removedAt: now, removedById: actor.personId, removalReason: input.reason })
      .where(
        and(
          eq(logbookParticipants.entryId, entryId),
          eq(logbookParticipants.userId, input.personId),
          eq(logbookParticipants.role, input.role),
          isNull(logbookParticipants.removedAt),
        ),
      );
    return {
      event: {
        action: "proposal.participant_removed",
        payload: { personId: input.personId, role: input.role, reason: input.reason },
      },
    };
  });
}

/** An admin replaces a consent giver in a stuck process, with a recorded reason. */
export async function replaceConsentGiver(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { personId: string; replacementId: string; reason: string },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    enforce(consentGiverReplacement(loaded.snapshot, actor, now, input));
    await assertPeopleWithAccess(tx, "replacementId", [input.replacementId]);
    await tx
      .update(logbookParticipants)
      .set({ removedAt: now, removedById: actor.personId, removalReason: input.reason })
      .where(
        and(
          eq(logbookParticipants.entryId, entryId),
          eq(logbookParticipants.userId, input.personId),
          eq(logbookParticipants.role, "consent_giver"),
          isNull(logbookParticipants.removedAt),
        ),
      );
    await tx.insert(logbookParticipants).values({
      entryId,
      userId: input.replacementId,
      role: "consent_giver",
      addedById: actor.personId,
      addedAt: now,
    });
    return {
      event: [
        {
          action: "proposal.participant_removed",
          payload: {
            personId: input.personId,
            role: "consent_giver",
            reason: input.reason,
            replacedBy: input.replacementId,
          },
        },
        {
          action: "proposal.participant_added",
          payload: { personId: input.replacementId, role: "consent_giver" },
        },
      ],
    };
  });
}

/** The proposer changes the decider in the feedback phase; afterwards only an admin, with a reason. */
export async function changeDecider(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { deciderId: string; reason: string | null },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    const check = deciderChange(loaded.snapshot, actor, input.deciderId);
    enforce(check);
    if (check.reasonRequired && !input.reason) throw invalid("reason", "Give a reason");
    await assertPeopleWithAccess(tx, "deciderId", [input.deciderId]);
    await tx
      .update(logbookDecisions)
      .set({ deciderId: input.deciderId, updatedAt: now })
      .where(eq(logbookDecisions.entryId, entryId));
    await tx.update(logbookProposals).set({ updatedAt: now }).where(eq(logbookProposals.entryId, entryId));
    return {
      event: {
        action: "proposal.decider_changed",
        payload: { from: loaded.snapshot.deciderId, to: input.deciderId, reason: input.reason },
      },
      restartReadiness: true,
    };
  });
}

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

/** The decider publishes the decision once the criteria are met. */
export async function publishDecision(
  db: Db,
  actor: Actor,
  entryId: string,
  input: PublishInput,
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    const { snapshot: s } = loaded;
    allow(actor.personId === s.deciderId, "Only the decider publishes the decision");
    assertReadVersion(loaded, input.version, "decide");
    if (!readiness(s, now).ready) throw conflict("The criteria to decide are not met yet", "not_ready");
    if (objectionHandlingRequired(s) && !input.objectionHandling)
      throw invalid("objectionHandling", "Explain how the objections were addressed");
    if (loaded.entry.supersedesId)
      await assertSupersedable(tx, loaded.entry.supersedesId, {
        reversibility: s.reversibility,
        proposal: true,
      });

    await tx
      .update(logbookEntries)
      .set({
        status: "decided",
        summary: input.summary,
        rationale: input.rationale,
        personalDataConfirmedAt: now,
        updatedAt: now,
      })
      .where(eq(logbookEntries.id, entryId));
    await tx
      .update(logbookDecisions)
      .set({ effectiveDate: input.effectiveDate, updatedAt: now })
      .where(eq(logbookDecisions.entryId, entryId));
    await tx.insert(logbookOutcomes).values({
      entryId,
      result: "adopted",
      finalText: input.finalText,
      objectionHandling: input.objectionHandling,
      decidedById: actor.personId,
      decidedOn: dateIn(now, s.timeZone),
      personalDataConfirmedAt: now,
      createdAt: now,
    });
    if (loaded.entry.supersedesId)
      await markSuperseded(tx, actor.personId, loaded.entry.supersedesId, entryId, now);
    return {
      event: { action: "proposal.decided", payload: { version: s.currentVersion } },
      searchText: true,
    };
  });
}

async function close(
  tx: Tx,
  actor: Actor,
  loaded: LoadedProposal,
  result: "rejected" | "withdrawn",
  rationale: string,
  now: Date,
): Promise<Effects<void>> {
  const entryId = loaded.entry.id;
  await tx
    .update(logbookEntries)
    .set({ status: result, rationale, personalDataConfirmedAt: now, updatedAt: now })
    .where(eq(logbookEntries.id, entryId));
  await tx.insert(logbookOutcomes).values({
    entryId,
    result,
    finalText: "",
    decidedById: actor.personId,
    decidedOn: dateIn(now, loaded.snapshot.timeZone),
    personalDataConfirmedAt: now,
    createdAt: now,
  });
  return {
    event: { action: result === "rejected" ? "proposal.rejected" : "proposal.withdrawn" },
    searchText: true,
  };
}

/** The only way to reject a proposal: the decider, with a rationale. */
export async function rejectProposal(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { rationale: string; version: number },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    allow(permissions(loaded.snapshot, actor, now).reject, "Only the decider rejects an open proposal");
    assertReadVersion(loaded, input.version, "decide");
    return close(tx, actor, loaded, "rejected", input.rationale, now);
  });
}

export async function withdrawProposal(
  db: Db,
  actor: Actor,
  entryId: string,
  input: { reason: string },
  now = new Date(),
) {
  return withProposal(db, actor, entryId, now, async (tx, loaded) => {
    allow(permissions(loaded.snapshot, actor, now).withdraw, "Only the proposer withdraws an open proposal");
    return close(tx, actor, loaded, "withdrawn", input.reason, now);
  });
}
