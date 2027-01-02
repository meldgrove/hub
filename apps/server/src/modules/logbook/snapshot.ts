import { and, asc, eq, getTableColumns, inArray, isNull } from "drizzle-orm";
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

/** The rules never need an entry's search data. */
const { searchVector: _searchVector, ...entryColumns } = getTableColumns(logbookEntries);

export interface LoadedProposal {
  entry: Omit<typeof logbookEntries.$inferSelect, "searchVector">;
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
  return (await loadProposals(db, [entryId], options)).get(entryId);
}

/** Groups rows by their entry, in their order. */
function byEntry<T extends { entryId: string }>(rows: T[]): (entryId: string) => T[] {
  const groups = Map.groupBy(rows, (row) => row.entryId);
  return (entryId) => groups.get(entryId) ?? [];
}

/** `loadProposal` for many, with the same few queries; IDs that are not a proposal are missing. */
export async function loadProposals(
  db: DbOrTx,
  entryIds: string[],
  options: { lock?: boolean } = {},
): Promise<Map<string, LoadedProposal>> {
  const loaded = new Map<string, LoadedProposal>();
  if (entryIds.length === 0) return loaded;
  const entryQuery = db
    .select(entryColumns)
    .from(logbookEntries)
    .where(inArray(logbookEntries.id, entryIds))
    .orderBy(asc(logbookEntries.id));
  const entries = (options.lock ? await entryQuery.for("update") : await entryQuery).filter(
    (entry) => entry.type === "decision",
  );
  if (entries.length === 0) return loaded;

  // One query after another: inside a transaction they share one connection.
  const proposalRows = await db
    .select()
    .from(logbookProposals)
    .where(
      inArray(
        logbookProposals.entryId,
        entries.map((entry) => entry.id),
      ),
    );
  // A logged decision has no proposal row.
  if (proposalRows.length === 0) return loaded;
  const proposals = new Map(proposalRows.map((row) => [row.entryId, row]));
  const ids = [...proposals.keys()];
  const decisionRows = await db
    .select({ decision: logbookDecisions, deciderRole: users.role })
    .from(logbookDecisions)
    .leftJoin(users, eq(users.id, logbookDecisions.deciderId))
    .where(inArray(logbookDecisions.entryId, ids));
  const decisions = new Map(decisionRows.map((row) => [row.decision.entryId, row]));
  const participantsOf = byEntry(
    await db
      .select({
        entryId: logbookParticipants.entryId,
        personId: logbookParticipants.userId,
        role: logbookParticipants.role,
        userRole: users.role,
      })
      .from(logbookParticipants)
      .innerJoin(users, eq(users.id, logbookParticipants.userId))
      .where(and(inArray(logbookParticipants.entryId, ids), isNull(logbookParticipants.removedAt))),
  );
  const responsesOf = byEntry(
    await db
      .select({
        entryId: logbookResponses.entryId,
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
      .where(inArray(logbookResponses.entryId, ids))
      .orderBy(asc(logbookResponses.createdAt), asc(logbookResponses.id)),
  );
  const versionsOf = byEntry(
    await db
      .select({
        entryId: logbookVersions.entryId,
        id: logbookVersions.id,
        number: logbookVersions.number,
      })
      .from(logbookVersions)
      .where(inArray(logbookVersions.entryId, ids)),
  );
  const { timeZone } = await getProcessSettings(db);

  for (const entry of entries) {
    const proposal = proposals.get(entry.id);
    if (!proposal) continue;
    const decided = decisions.get(entry.id);
    if (!decided) throw new Error("A proposal has no decision row");
    const { decision, deciderRole } = decided;
    const current = versionsOf(entry.id).find((version) => version.number === proposal.currentVersion);
    if (!current) throw new Error("A proposal has no current version");
    loaded.set(entry.id, {
      entry,
      proposal,
      decision,
      currentVersionId: current.id,
      snapshot: {
        status: entry.status as ProposalStatus,
        reversibility: decision.reversibility,
        proposerId: entry.authorId,
        deciderId: decision.deciderId,
        deciderHasAccess: deciderRole != null,
        timeZone,
        submittedOn: entry.submittedAt ? dateIn(entry.submittedAt, timeZone) : null,
        feedbackDeadline: proposal.feedbackDeadline,
        objectionPeriodDays: proposal.objectionPeriodDays,
        objectionRoundStartedAt: proposal.objectionRoundStartedAt,
        objectionDeadline: proposal.objectionDeadline,
        currentVersion: proposal.currentVersion,
        goResetAt: proposal.goResetAt,
        participants: participantsOf(entry.id)
          .filter(
            (p): p is typeof p & { role: RequestedRole } =>
              p.role === "consent_giver" || p.role === "feedback_giver",
          )
          .map((p) => ({ personId: p.personId, role: p.role, hasAccess: p.userRole != null })),
        responses: responsesOf(entry.id).map(({ entryId: _entryId, ...response }) => response),
      },
    });
  }
  return loaded;
}
