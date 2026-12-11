import { and, asc, eq, isNull } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import {
  logbookDecisions,
  logbookEntries,
  logbookParticipants,
  logbookProposals,
  logbookResponses,
  logbookVersions,
} from "./schema";
import { users } from "../../db/schema";
import { dateIn } from "./calendar";
import { getProcessSettings } from "./settings";
import type { ProposalSnapshot, ProposalStatus, RequestedRole } from "./rules";

export interface LoadedProposal {
  entry: typeof logbookEntries.$inferSelect;
  proposal: typeof logbookProposals.$inferSelect;
  decision: typeof logbookDecisions.$inferSelect;
  snapshot: ProposalSnapshot;
  currentVersionId: string;
}

/**
 * Loads everything the rules need for one proposal. Pass `lock` inside a
 * transaction to serialize writes on the same proposal.
 */
export async function loadProposal(
  db: DbOrTx,
  entryId: string,
  options: { lock?: boolean } = {},
): Promise<LoadedProposal | undefined> {
  const entryQuery = db.select().from(logbookEntries).where(eq(logbookEntries.id, entryId));
  const [entryRow] = options.lock ? await entryQuery.for("update") : await entryQuery;
  if (!entryRow || entryRow.type !== "decision") return undefined;

  // One query after another: inside a transaction they share one connection.
  const [proposalRow] = await db.select().from(logbookProposals).where(eq(logbookProposals.entryId, entryId));
  // A logged decision has no proposal row.
  if (!proposalRow) return undefined;
  const [decisionRow] = await db.select().from(logbookDecisions).where(eq(logbookDecisions.entryId, entryId));
  const participants = await db
    .select({ personId: logbookParticipants.userId, role: logbookParticipants.role, userRole: users.role })
    .from(logbookParticipants)
    .innerJoin(users, eq(users.id, logbookParticipants.userId))
    .where(and(eq(logbookParticipants.entryId, entryId), isNull(logbookParticipants.removedAt)));
  const responses = await db
    .select({
      id: logbookResponses.id,
      personId: logbookResponses.userId,
      kind: logbookResponses.kind,
      versionNumber: logbookVersions.number,
      createdAt: logbookResponses.createdAt,
      resolvedAt: logbookResponses.resolvedAt,
      withdrawnAt: logbookResponses.withdrawnAt,
      parentId: logbookResponses.parentId,
    })
    .from(logbookResponses)
    .innerJoin(logbookVersions, eq(logbookVersions.id, logbookResponses.versionId))
    .where(eq(logbookResponses.entryId, entryId))
    .orderBy(asc(logbookResponses.createdAt), asc(logbookResponses.id));
  const versions = await db
    .select({ id: logbookVersions.id, number: logbookVersions.number })
    .from(logbookVersions)
    .where(eq(logbookVersions.entryId, entryId));
  const settings = await getProcessSettings(db);
  if (!decisionRow) throw new Error("A proposal has no decision row");
  const current = versions.find((version) => version.number === proposalRow.currentVersion);
  if (!current) throw new Error("A proposal has no current version");
  const [decider] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, decisionRow.deciderId));

  return {
    entry: entryRow,
    proposal: proposalRow,
    decision: decisionRow,
    currentVersionId: current.id,
    snapshot: {
      status: entryRow.status as ProposalStatus,
      reversibility: decisionRow.reversibility,
      proposerId: entryRow.authorId,
      deciderId: decisionRow.deciderId,
      deciderHasAccess: decider?.role != null,
      timeZone: settings.timeZone,
      submittedOn: entryRow.submittedAt ? dateIn(entryRow.submittedAt, settings.timeZone) : null,
      feedbackDeadline: proposalRow.feedbackDeadline,
      objectionPeriodDays: proposalRow.objectionPeriodDays,
      objectionRoundStartedAt: proposalRow.objectionRoundStartedAt,
      objectionDeadline: proposalRow.objectionDeadline,
      currentVersion: proposalRow.currentVersion,
      goResetAt: proposalRow.goResetAt,
      participants: participants
        .filter(
          (p): p is typeof p & { role: RequestedRole } =>
            p.role === "consent_giver" || p.role === "feedback_giver",
        )
        .map((p) => ({ personId: p.personId, role: p.role, hasAccess: p.userRole != null })),
      responses,
    },
  };
}
