import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { ProposalView, SubmissionGap, Task } from "@hub/shared/api/proposals";
import type { DbOrTx } from "../../db/client";
import {
  logbookDecisions,
  logbookEntries,
  logbookProposals,
  logbookResponses,
  logbookVersions,
} from "./schema";
import { users } from "../../db/schema";
import { iso, isoRequired } from "../../core/iso";
import { submissionGaps } from "./process";
import { personName } from "./queries";
import {
  awaitsAnswer,
  blockingObjections,
  canStartObjectionRound,
  consentGiverReplacement,
  deciderChange,
  isConsentGiver,
  isConsentingGo,
  mayGiveConsent,
  objectionHandlingRequired,
  objectionResolution,
  openObjections,
  openQuestions,
  participantAddition,
  participantRemoval,
  participantState,
  permissions,
  readiness,
  type Actor,
  type Check,
} from "./rules";
import { getProcessSettings, processToday } from "./settings";
import { loadProposal, loadProposals } from "./snapshot";

const checkResult = (check: Check) => ({ ok: check.ok, code: check.ok ? null : (check.code ?? null) });

/**
 * Everything the proposal page shows, for one viewer. The rules decide which
 * of the people with access the page offers for each choice.
 */
export async function getProposalView(
  db: DbOrTx,
  entryId: string,
  viewer: Actor,
  now = new Date(),
): Promise<ProposalView | undefined> {
  const loaded = await loadProposal(db, entryId);
  if (!loaded) return undefined;
  const s = loaded.snapshot;

  const [versions, rows, candidates, gaps] = await Promise.all([
    db
      .select({
        id: logbookVersions.id,
        number: logbookVersions.number,
        text: logbookVersions.text,
        changeNote: logbookVersions.changeNote,
        createdAt: logbookVersions.createdAt,
        authorId: users.id,
        authorName: personName(users),
      })
      .from(logbookVersions)
      .innerJoin(users, eq(users.id, logbookVersions.createdById))
      .where(eq(logbookVersions.entryId, entryId))
      .orderBy(asc(logbookVersions.number)),
    db
      .select({
        id: logbookResponses.id,
        personId: logbookResponses.userId,
        personName: personName(users),
        kind: logbookResponses.kind,
        text: logbookResponses.text,
        parentId: logbookResponses.parentId,
        createdAt: logbookResponses.createdAt,
        resolvedAt: logbookResponses.resolvedAt,
        resolutionNote: logbookResponses.resolutionNote,
        withdrawnAt: logbookResponses.withdrawnAt,
        versionNumber: logbookVersions.number,
      })
      .from(logbookResponses)
      .innerJoin(logbookVersions, eq(logbookVersions.id, logbookResponses.versionId))
      .innerJoin(users, eq(users.id, logbookResponses.userId))
      .where(eq(logbookResponses.entryId, entryId))
      .orderBy(asc(logbookResponses.createdAt), asc(logbookResponses.id)),
    // Only someone who can change people needs the candidates.
    s.status === "feedback" || s.status === "objection_round"
      ? db.select({ id: users.id }).from(users).where(isNotNull(users.role))
      : Promise.resolve([]),
    s.status === "draft"
      ? submissionGaps(db, loaded, now)
      : Promise.resolve({} as Partial<Record<SubmissionGap, string>>),
  ]);

  const people = new Map<string, string>();
  for (const r of rows) people.set(r.personId, r.personName);
  const named = await db
    .select({ id: users.id, name: personName(users) })
    .from(users)
    .where(
      inArray(users.id, [...new Set([s.proposerId, s.deciderId, ...s.participants.map((p) => p.personId)])]),
    );
  for (const p of named) people.set(p.id, p.name);
  const person = (id: string) => ({ id, name: people.get(id) ?? "" });

  const candidateIds = candidates.map((c) => c.id);
  const open = new Set(openObjections(s).map((r) => r.id));
  const blocking = new Set(blockingObjections(s).map((r) => r.id));
  const items = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    person: { id: r.personId, name: r.personName },
    text: r.text,
    versionNumber: r.versionNumber,
    createdAt: isoRequired(r.createdAt),
    resolvedAt: iso(r.resolvedAt),
    resolutionNote: r.resolutionNote,
    withdrawnAt: iso(r.withdrawnAt),
  }));
  const parentOf = new Map(rows.map((r) => [r.id, r.parentId]));
  const snapshotResponse = new Map(s.responses.map((r) => [r.id, r]));
  const removal = (p: (typeof s.participants)[number]) => {
    const check = participantRemoval(s, viewer, now, p);
    return { ...checkResult(check), reasonRequired: check.ok && check.reasonRequired };
  };
  const decider = deciderChange(s, viewer);
  const allowed = permissions(s, viewer, now);

  return {
    status: s.status,
    reversibility: s.reversibility,
    reversibilityReason: loaded.decision.reversibilityReason,
    question: loaded.proposal.question,
    feedbackDeadline: loaded.proposal.feedbackDeadline,
    objectionPeriodDays: loaded.proposal.objectionPeriodDays,
    objectionDeadline: loaded.proposal.objectionDeadline,
    timeZone: s.timeZone,
    readySince: iso(loaded.proposal.readySince),
    currentVersion: s.currentVersion,
    proposer: person(s.proposerId),
    decider: { ...person(s.deciderId), hasAccess: s.deciderHasAccess },
    versions: versions.map((v) => ({
      id: v.id,
      number: v.number,
      text: v.text,
      changeNote: v.changeNote,
      createdAt: isoRequired(v.createdAt),
      author: { id: v.authorId, name: v.authorName },
    })),
    participants: s.participants.map((p) => ({
      person: person(p.personId),
      role: p.role,
      hasAccess: p.hasAccess,
      state: participantState(s, p.personId, p.hasAccess),
      removal: removal(p),
      replacements:
        p.role === "consent_giver"
          ? candidateIds.filter(
              (id) => consentGiverReplacement(s, viewer, now, { personId: p.personId, replacementId: id }).ok,
            )
          : [],
    })),
    questions: items
      .filter((r) => r.kind === "question")
      .map((q) => ({
        ...q,
        answer: items.find((a) => a.kind === "answer" && parentOf.get(a.id) === q.id) ?? null,
      })),
    feedback: items.filter((r) => r.kind === "feedback"),
    objections: items
      .filter((r) => r.kind === "objection")
      .map((o) => ({
        ...o,
        open: open.has(o.id),
        blocking: blocking.has(o.id),
        mayResolve: objectionResolution(s, viewer, o.id).ok,
      })),
    gos: items
      .filter((r) => r.kind === "go")
      .map((g) => {
        const response = snapshotResponse.get(g.id);
        return { ...g, current: response ? isConsentingGo(s, response) : false };
      }),
    permissions: { ...allowed, startObjectionRound: checkResult(allowed.startObjectionRound) },
    deciderChange: { ...checkResult(decider), reasonRequired: decider.ok && decider.reasonRequired },
    choices: {
      feedbackGivers: candidateIds.filter(
        (id) => participantAddition(s, viewer, now, { personId: id, role: "feedback_giver" }).ok,
      ),
      consentGivers: candidateIds.filter(
        (id) => participantAddition(s, viewer, now, { personId: id, role: "consent_giver" }).ok,
      ),
      deciders: candidateIds.filter((id) => deciderChange(s, viewer, id).ok),
      consentGiversForOneWay: candidateIds.filter((id) => mayGiveConsent(s.proposerId, id).ok),
    },
    readiness: readiness(s, now),
    objectionHandlingRequired: objectionHandlingRequired(s),
    submissionGaps: Object.keys(gaps) as SubmissionGap[],
    viewerIsConsentGiver: isConsentGiver(s, viewer.personId),
  };
}

// ---------------------------------------------------------------------------
// My tasks
// ---------------------------------------------------------------------------

/** What is waiting for this person: drafts, answers, decisions, open points, and decisions due for review. */
export async function getMyTasks(db: DbOrTx, personId: string, now = new Date()): Promise<Task[]> {
  const [candidates, today] = await Promise.all([
    db
      .select({
        id: logbookEntries.id,
        number: logbookEntries.number,
        title: logbookEntries.title,
        status: logbookEntries.status,
      })
      .from(logbookEntries)
      .innerJoin(logbookProposals, eq(logbookProposals.entryId, logbookEntries.id))
      .innerJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
      .where(
        or(
          and(eq(logbookEntries.status, "draft"), eq(logbookEntries.authorId, personId)),
          and(
            inArray(logbookEntries.status, ["feedback", "objection_round"]),
            or(
              eq(logbookEntries.authorId, personId),
              eq(logbookDecisions.deciderId, personId),
              sql`exists (select 1 from logbook_participants p where p.entry_id = ${logbookEntries.id} and p.user_id = ${personId} and p.removed_at is null)`,
            ),
          ),
        ),
      )
      .orderBy(asc(logbookEntries.number)),
    processToday(db, now),
  ]);

  const tasks: Task[] = [];
  const task = (
    candidate: { id: string; number: number; title: string },
    kind: Task["kind"],
    extra: { count?: number; due?: string | null } = {},
  ): Task => ({
    key: `${candidate.id}:${kind}`,
    kind,
    number: candidate.number,
    title: candidate.title,
    count: extra.count ?? null,
    due: extra.due ?? null,
  });

  const proposals = await loadProposals(
    db,
    candidates.flatMap(({ id, status }) => (status === "draft" ? [] : [id])),
  );
  for (const candidate of candidates) {
    if (candidate.status === "draft") {
      tasks.push(task(candidate, "draft"));
      continue;
    }
    const loaded = proposals.get(candidate.id);
    if (!loaded) continue;
    const s = loaded.snapshot;

    if (awaitsAnswer(s, personId)) {
      if (s.status === "feedback") tasks.push(task(candidate, "feedback", { due: s.feedbackDeadline }));
      else if (s.reversibility === "one_way")
        tasks.push(task(candidate, "go", { count: s.currentVersion, due: s.objectionDeadline }));
      else tasks.push(task(candidate, "answer", { due: s.objectionDeadline }));
    }
    if (s.deciderId === personId && readiness(s, now).ready) tasks.push(task(candidate, "decide"));
    if (s.proposerId === personId) {
      const questions = openQuestions(s).length;
      if (questions > 0) tasks.push(task(candidate, "questions", { count: questions }));
      const objections = openObjections(s).length;
      if (objections > 0) tasks.push(task(candidate, "objections", { count: objections }));
      if (s.status === "feedback" && canStartObjectionRound(s, now).ok)
        tasks.push(task(candidate, "start", { due: s.feedbackDeadline }));
    }
  }

  // Decisions in force whose review date has come, for their decider and author,
  // until an addendum records the review (or a new decision replaces it).
  const { timeZone } = await getProcessSettings(db);
  const reviews = await db
    .select({
      id: logbookEntries.id,
      number: logbookEntries.number,
      title: logbookEntries.title,
      reviewDate: logbookDecisions.reviewDate,
    })
    .from(logbookEntries)
    .innerJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
    .where(
      and(
        inArray(logbookEntries.status, ["decided", "published"]),
        isNull(logbookEntries.supersededById),
        isNotNull(logbookDecisions.reviewDate),
        lte(logbookDecisions.reviewDate, today),
        or(eq(logbookDecisions.deciderId, personId), eq(logbookEntries.authorId, personId)),
        sql`not exists (select 1 from logbook_addenda a where a.entry_id = ${logbookEntries.id}
          and (a.created_at at time zone ${timeZone})::date >= ${logbookDecisions.reviewDate})`,
      ),
    )
    .orderBy(asc(logbookDecisions.reviewDate), asc(logbookEntries.number));
  for (const review of reviews) tasks.push(task(review, "review", { due: review.reviewDate }));
  return tasks;
}
