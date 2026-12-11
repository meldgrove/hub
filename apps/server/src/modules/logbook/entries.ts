import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type {
  AddendumInput,
  DecisionInput,
  EntryRef,
  Impact,
  NoteInput,
  Reversibility,
} from "@hub/shared/api/logbook";
import type { Db, Tx } from "../../db/client";
import {
  logbookAddenda,
  logbookDecisions,
  logbookEntries,
  logbookEntryTags,
  logbookEntryTeams,
  logbookOutcomes,
  logbookParticipants,
  logbookRelations,
  logbookRevisions,
  logbookTags,
} from "./schema";
import { teams, users, userTeams } from "../../db/schema";
import { forbidden, notFound, validationError } from "../../http/errors";
import { recordEvent, type EventAction } from "./events";
import { processToday } from "./settings";
import type { Actor } from "./rules";

/*
 * Writes for logged entries (updates, learnings and decisions), impact,
 * addenda and tags. Every write runs in one transaction with its event.
 * Proposals and their status changes belong to process.ts.
 */

export const invalid = (field: string, message: string) => validationError({ [field]: message }, message);

/** Statuses of a decision in force or on record: logged, or a decided proposal. */
export const DECIDED_STATUSES = ["published", "decided"] as const;

// ---------------------------------------------------------------------------
// Reference checks
// ---------------------------------------------------------------------------

/** Teams the actor may name as the owning team: their own active teams; admins any active team. */
export async function ownerTeamIds(db: Db | Tx, actor: Actor): Promise<string[]> {
  const rows = actor.isAdmin
    ? await db.select({ id: teams.id }).from(teams).where(eq(teams.isActive, true))
    : await db
        .select({ id: teams.id })
        .from(userTeams)
        .innerJoin(teams, eq(teams.id, userTeams.teamId))
        .where(and(eq(userTeams.userId, actor.personId), eq(teams.isActive, true)));
  return rows.map((row) => row.id);
}

/** The owning team must be one the actor may choose; none only for people in no team. */
export async function assertOwnerTeam(tx: Tx, actor: Actor, teamId: string | null) {
  const allowed = await ownerTeamIds(tx, actor);
  if (teamId === null) {
    if (allowed.length > 0) throw invalid("teamId", "Choose a team");
    return;
  }
  if (!allowed.includes(teamId)) throw invalid("teamId", "Choose one of your teams");
}

export async function assertTeams(tx: Tx, field: string, teamIds: string[]) {
  if (teamIds.length === 0) return;
  const rows = await tx.select({ id: teams.id }).from(teams).where(inArray(teams.id, teamIds));
  if (rows.length !== teamIds.length) throw invalid(field, "Choose teams from the list");
}

export async function assertActiveTags(tx: Tx, tagIds: string[]) {
  if (tagIds.length === 0) return;
  const rows = await tx
    .select({ id: logbookTags.id })
    .from(logbookTags)
    .where(and(inArray(logbookTags.id, tagIds), eq(logbookTags.isActive, true)));
  if (rows.length !== tagIds.length) throw invalid("tagIds", "Choose tags from the list");
}

/** Only people with access can be chosen. */
export async function assertPeopleWithAccess(tx: Tx, field: string, userIds: string[]) {
  if (userIds.length === 0) return;
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, userIds), isNotNull(users.role)));
  if (rows.length !== new Set(userIds).size) throw invalid(field, "Choose people who have access");
}

export async function assertPublishedEntries(tx: Tx, field: string, entryIds: string[]) {
  if (entryIds.length === 0) return;
  const rows = await tx
    .select({ id: logbookEntries.id })
    .from(logbookEntries)
    .where(and(inArray(logbookEntries.id, entryIds), inArray(logbookEntries.status, [...DECIDED_STATUSES])));
  if (rows.length !== entryIds.length) throw invalid(field, "Choose published entries or decisions");
}

/**
 * Checks that `targetId` is a decision in force that the new decision may
 * replace: a two-way decision by any decision; a one-way decision only
 * through a one-way proposal. Locks the target row.
 */
export async function assertSupersedable(
  tx: Tx,
  targetId: string,
  replacement: { reversibility: Reversibility; proposal: boolean },
) {
  const [target] = await tx
    .select({
      type: logbookEntries.type,
      status: logbookEntries.status,
      supersededById: logbookEntries.supersededById,
      reversibility: logbookDecisions.reversibility,
    })
    .from(logbookEntries)
    .leftJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
    .where(eq(logbookEntries.id, targetId))
    .for("update", { of: logbookEntries });
  if (
    !target ||
    target.type !== "decision" ||
    !(DECIDED_STATUSES as readonly string[]).includes(target.status)
  ) {
    throw invalid("supersedesId", "Choose a decision");
  }
  if (target.supersededById) throw invalid("supersedesId", "This decision has already been replaced");
  if (
    target.reversibility === "one_way" &&
    !(replacement.proposal && replacement.reversibility === "one_way")
  ) {
    throw invalid("supersedesId", "A one-way decision can only be replaced through a one-way proposal");
  }
}

/** Flags the replaced decision; it keeps its status. */
export async function markSuperseded(
  tx: Tx,
  actorId: string,
  targetId: string,
  replacementId: string,
  now: Date,
) {
  await tx
    .update(logbookEntries)
    .set({ supersededById: replacementId, updatedAt: now })
    .where(and(eq(logbookEntries.id, targetId), isNull(logbookEntries.supersededById)));
  await recordEvent(tx, {
    actorId,
    action: "entry.superseded",
    entryId: targetId,
    payload: { supersededById: replacementId },
  });
}

/** Rebuilds the text the full-text search covers beyond title and summary. */
export async function refreshSearchText(tx: Tx, entryId: string) {
  await tx.execute(sql`
    update logbook_entries e set search_text = concat_ws(E'\n\n',
      nullif(e.body, ''),
      nullif(e.rationale, ''),
      (select concat_ws(E'\n\n', p.question,
         (select v.text from logbook_versions v where v.entry_id = p.entry_id order by v.number desc limit 1))
       from logbook_proposals p where p.entry_id = e.id),
      (select concat_ws(E'\n\n', nullif(o.final_text, ''), o.objection_handling) from logbook_outcomes o where o.entry_id = e.id),
      (select string_agg(a.text, E'\n\n' order by a.created_at) from logbook_addenda a where a.entry_id = e.id)
    )
    where e.id = ${entryId}
  `);
}

export async function setTags(tx: Tx, entryId: string, tagIds: string[]) {
  await tx.delete(logbookEntryTags).where(eq(logbookEntryTags.entryId, entryId));
  if (tagIds.length > 0)
    await tx.insert(logbookEntryTags).values(tagIds.map((tagId) => ({ entryId, tagId })));
}

export async function setAffectedTeams(tx: Tx, entryId: string, teamIds: string[]) {
  await tx.delete(logbookEntryTeams).where(eq(logbookEntryTeams.entryId, entryId));
  if (teamIds.length > 0)
    await tx.insert(logbookEntryTeams).values(teamIds.map((teamId) => ({ entryId, teamId })));
}

export async function setRelations(tx: Tx, entryId: string, relatedIds: string[]) {
  await tx.delete(logbookRelations).where(eq(logbookRelations.entryId, entryId));
  if (relatedIds.length > 0) {
    await tx
      .insert(logbookRelations)
      .values(relatedIds.map((relatedEntryId) => ({ entryId, relatedEntryId })));
  }
}

/** Runs an entry write with its event and, when the searched text changed, a new search text. */
async function writeEntry<T>(
  db: Db,
  run: (tx: Tx) => Promise<{
    entryId: string;
    event: { actorId: string; action: EventAction; payload?: Record<string, unknown> };
    searchText?: boolean;
    result: T;
  } | null>,
): Promise<T | undefined> {
  return db.transaction(async (tx) => {
    const effects = await run(tx);
    if (!effects) return undefined;
    await recordEvent(tx, { entryId: effects.entryId, ...effects.event });
    if (effects.searchText) await refreshSearchText(tx, effects.entryId);
    return effects.result;
  });
}

// ---------------------------------------------------------------------------
// Updates and learnings
// ---------------------------------------------------------------------------

/** Publishes an update or a learning right away. */
export async function createNote(
  db: Db,
  actor: Actor,
  input: NoteInput,
  now = new Date(),
): Promise<EntryRef> {
  const created = await writeEntry(db, async (tx) => {
    await assertOwnerTeam(tx, actor, input.teamId);
    await assertTeams(tx, "affectedTeamIds", input.affectedTeamIds);
    await assertActiveTags(tx, input.tagIds);
    await assertPublishedEntries(tx, "relatedIds", input.relatedIds);
    const [row] = await tx
      .insert(logbookEntries)
      .values({
        type: input.type,
        status: "published",
        title: input.title,
        summary: input.summary,
        body: input.body,
        rationale: input.rationale,
        impact: input.impact,
        teamId: input.teamId,
        authorId: actor.personId,
        links: input.links,
        personalDataConfirmedAt: now,
        submittedAt: now,
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: logbookEntries.id, number: logbookEntries.number });
    const entry = row!;
    await setTags(tx, entry.id, input.tagIds);
    await setAffectedTeams(tx, entry.id, input.affectedTeamIds);
    await setRelations(tx, entry.id, input.relatedIds);
    await tx.insert(logbookRevisions).values({
      entryId: entry.id,
      revision: 1,
      type: input.type,
      title: input.title,
      summary: input.summary,
      body: input.body,
      rationale: input.rationale,
      impact: input.impact,
      teamId: input.teamId,
      tagIds: input.tagIds,
      affectedTeamIds: input.affectedTeamIds,
      links: input.links,
      relatedEntryIds: input.relatedIds,
      editedById: actor.personId,
      personalDataConfirmedAt: now,
      createdAt: now,
    });
    return {
      entryId: entry.id,
      event: { actorId: actor.personId, action: "entry.published", payload: { type: input.type } },
      searchText: true,
      result: entry,
    };
  });
  return created!;
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value));

/**
 * Saves a corrected update or learning as a new revision; the type may
 * change between the two. Only its author may edit it. Returns the new
 * revision number, or undefined when nothing changed.
 */
export async function editNote(
  db: Db,
  actor: Actor,
  entryId: string,
  input: NoteInput,
  now = new Date(),
): Promise<number | undefined> {
  return writeEntry(db, async (tx) => {
    const [current] = await tx
      .select()
      .from(logbookEntries)
      .where(eq(logbookEntries.id, entryId))
      .for("update");
    if (!current || current.type === "decision" || current.status !== "published") {
      throw notFound("This update or learning does not exist");
    }
    if (current.authorId !== actor.personId) throw forbidden("Only the author can edit this entry");
    if (input.relatedIds.includes(entryId))
      throw invalid("relatedIds", "An entry cannot be related to itself");

    // A team or tag that became inactive later may stay on the entry.
    if (input.teamId !== current.teamId) await assertOwnerTeam(tx, actor, input.teamId);
    await assertTeams(tx, "affectedTeamIds", input.affectedTeamIds);
    const currentTags = await tx
      .select({ id: logbookEntryTags.tagId })
      .from(logbookEntryTags)
      .where(eq(logbookEntryTags.entryId, entryId));
    await assertActiveTags(
      tx,
      input.tagIds.filter((tagId) => !currentTags.some((tag) => tag.id === tagId)),
    );
    await assertPublishedEntries(tx, "relatedIds", input.relatedIds);

    const [latest] = await tx
      .select()
      .from(logbookRevisions)
      .where(eq(logbookRevisions.entryId, entryId))
      .orderBy(desc(logbookRevisions.revision))
      .limit(1);
    const unchanged =
      latest &&
      latest.type === input.type &&
      latest.title === input.title &&
      latest.summary === input.summary &&
      latest.body === input.body &&
      latest.rationale === input.rationale &&
      current.impact === input.impact &&
      latest.teamId === input.teamId &&
      sameSet(latest.tagIds, input.tagIds) &&
      sameSet(latest.affectedTeamIds, input.affectedTeamIds) &&
      sameSet(latest.relatedEntryIds, input.relatedIds) &&
      JSON.stringify(latest.links) === JSON.stringify(input.links);
    if (unchanged) return null;

    const revision = (latest?.revision ?? 0) + 1;
    await tx
      .update(logbookEntries)
      .set({
        type: input.type,
        title: input.title,
        summary: input.summary,
        body: input.body,
        rationale: input.rationale,
        impact: input.impact,
        teamId: input.teamId,
        links: input.links,
        personalDataConfirmedAt: now,
        editedAt: now,
        updatedAt: now,
      })
      .where(eq(logbookEntries.id, entryId));
    await setTags(tx, entryId, input.tagIds);
    await setAffectedTeams(tx, entryId, input.affectedTeamIds);
    await setRelations(tx, entryId, input.relatedIds);
    await tx.insert(logbookRevisions).values({
      entryId,
      revision,
      type: input.type,
      title: input.title,
      summary: input.summary,
      body: input.body,
      rationale: input.rationale,
      impact: input.impact,
      teamId: input.teamId,
      tagIds: input.tagIds,
      affectedTeamIds: input.affectedTeamIds,
      links: input.links,
      relatedEntryIds: input.relatedIds,
      editedById: actor.personId,
      personalDataConfirmedAt: now,
      createdAt: now,
    });
    return {
      entryId,
      event: { actorId: actor.personId, action: "entry.edited", payload: { revision } },
      searchText: true,
      result: revision,
    };
  });
}

// ---------------------------------------------------------------------------
// Logged decisions
// ---------------------------------------------------------------------------

/**
 * Publishes a decision made elsewhere. It is never edited; corrections are
 * addenda. A decision it supersedes is flagged and keeps its status.
 */
export async function logDecision(
  db: Db,
  actor: Actor,
  input: DecisionInput,
  now = new Date(),
): Promise<EntryRef> {
  const created = await writeEntry(db, async (tx) => {
    if (input.decidedOn > (await processToday(tx, now)))
      throw invalid("decidedOn", "The decision date cannot be in the future");
    await assertOwnerTeam(tx, actor, input.teamId);
    await assertTeams(tx, "affectedTeamIds", input.affectedTeamIds);
    await assertActiveTags(tx, input.tagIds);
    await assertPeopleWithAccess(tx, "deciderId", [input.deciderId]);
    await assertPeopleWithAccess(tx, "involvedIds", input.involvedIds);
    await assertPublishedEntries(tx, "relatedIds", input.relatedIds);
    if (input.supersedesId)
      await assertSupersedable(tx, input.supersedesId, {
        reversibility: input.reversibility,
        proposal: false,
      });

    const [row] = await tx
      .insert(logbookEntries)
      .values({
        type: "decision",
        status: "published",
        title: input.title,
        summary: input.summary,
        body: input.body,
        rationale: input.rationale,
        impact: input.impact,
        teamId: input.teamId,
        authorId: actor.personId,
        links: input.links,
        supersedesId: input.supersedesId,
        personalDataConfirmedAt: now,
        submittedAt: now,
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: logbookEntries.id, number: logbookEntries.number });
    const entry = row!;
    await tx.insert(logbookDecisions).values({
      entryId: entry.id,
      reversibility: input.reversibility,
      reversibilityReason: input.reversibility === "one_way" ? input.reversibilityReason || null : null,
      deciderId: input.deciderId,
      howDecided: input.howDecided,
      effectiveDate: input.effectiveDate,
      reviewDate: input.reviewDate,
      updatedAt: now,
    });
    await tx.insert(logbookOutcomes).values({
      entryId: entry.id,
      result: "recorded",
      finalText: input.decisionText,
      decidedById: input.deciderId,
      decidedOn: input.decidedOn,
      personalDataConfirmedAt: now,
      createdAt: now,
    });
    if (input.involvedIds.length > 0) {
      await tx.insert(logbookParticipants).values(
        input.involvedIds.map((userId) => ({
          entryId: entry.id,
          userId,
          role: "involved" as const,
          addedById: actor.personId,
          addedAt: now,
        })),
      );
    }
    await setTags(tx, entry.id, input.tagIds);
    await setAffectedTeams(tx, entry.id, input.affectedTeamIds);
    await setRelations(tx, entry.id, input.relatedIds);
    if (input.supersedesId) await markSuperseded(tx, actor.personId, input.supersedesId, entry.id, now);
    return {
      entryId: entry.id,
      event: {
        actorId: actor.personId,
        action: "entry.published",
        payload: { type: "decision", supersedesId: input.supersedesId },
      },
      searchText: true,
      result: entry,
    };
  });
  return created!;
}

// ---------------------------------------------------------------------------
// Impact and addenda
// ---------------------------------------------------------------------------

/** Who may change an entry's impact: its author, the decider, or an admin. Not on drafts. */
export function mayChangeImpact(
  actor: Actor,
  entry: { status: string; authorId: string; deciderId: string | null },
): boolean {
  if (entry.status === "draft") return false;
  return actor.isAdmin || entry.authorId === actor.personId || entry.deciderId === actor.personId;
}

/** Who may add an addendum to a decision in force or on record: the decider, the author, or an admin. */
export function mayAddAddendum(
  actor: Actor,
  entry: { type: string; status: string; authorId: string; deciderId: string | null },
): boolean {
  if (entry.type !== "decision" || !(DECIDED_STATUSES as readonly string[]).includes(entry.status))
    return false;
  return actor.isAdmin || entry.authorId === actor.personId || entry.deciderId === actor.personId;
}

async function lockForChange(tx: Tx, entryId: string) {
  const [row] = await tx
    .select({
      type: logbookEntries.type,
      status: logbookEntries.status,
      authorId: logbookEntries.authorId,
      impact: logbookEntries.impact,
      deciderId: logbookDecisions.deciderId,
    })
    .from(logbookEntries)
    .leftJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
    .where(eq(logbookEntries.id, entryId))
    .for("update", { of: logbookEntries });
  if (!row) throw notFound("This entry does not exist");
  return row;
}

/** Impact classifies an entry and is not part of its content, so it may change after publication. */
export async function changeImpact(db: Db, actor: Actor, entryId: string, impact: Impact, now = new Date()) {
  await writeEntry(db, async (tx) => {
    const current = await lockForChange(tx, entryId);
    if (current.status === "draft") throw notFound("This entry does not exist");
    if (!mayChangeImpact(actor, current))
      throw forbidden("Only the author, the decider or an admin can change the impact");
    if (current.impact === impact) return null;
    await tx.update(logbookEntries).set({ impact, updatedAt: now }).where(eq(logbookEntries.id, entryId));
    return {
      entryId,
      event: {
        actorId: actor.personId,
        action: "entry.impact_changed",
        payload: { from: current.impact, to: impact },
      },
      result: undefined,
    };
  });
}

export async function addAddendum(
  db: Db,
  actor: Actor,
  entryId: string,
  input: AddendumInput,
  now = new Date(),
) {
  const created = await writeEntry(db, async (tx) => {
    const current = await lockForChange(tx, entryId);
    if (current.status === "draft") throw notFound("This entry does not exist");
    if (!mayAddAddendum(actor, current))
      throw forbidden("Only the decider, the author or an admin can add an addendum");
    const [row] = await tx
      .insert(logbookAddenda)
      .values({
        entryId,
        authorId: actor.personId,
        text: input.text,
        personalDataConfirmedAt: now,
        createdAt: now,
      })
      .returning({ id: logbookAddenda.id });
    await tx.update(logbookEntries).set({ updatedAt: now }).where(eq(logbookEntries.id, entryId));
    return {
      entryId,
      event: { actorId: actor.personId, action: "entry.addendum_added", payload: { addendumId: row!.id } },
      searchText: true,
      result: row!,
    };
  });
  return created!;
}
