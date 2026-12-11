import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import {
  MUST_READ_DAYS,
  SUMMARY_MAX,
  TIMELINE_PAGE_SIZE,
  parseEntryRef,
  type EntryDetailBase,
  type EntryHistory,
  type EventDetails,
  type ImportantDecisions,
  type Impact,
  type LogbookOptions,
  type NoteValues,
  type PickerEntry,
  type TagList,
  type Timeline,
  type TimelineQuery,
} from "@hub/shared/api/logbook";
import type { DraftValues } from "@hub/shared/api/proposals";
import type { DbOrTx } from "../../db/client";
import {
  logbookAddenda,
  logbookDecisions,
  logbookEntries,
  logbookEntryTags,
  logbookEntryTeams,
  logbookEvents,
  logbookOutcomes,
  logbookParticipants,
  logbookProposals,
  logbookRelations,
  logbookRevisions,
  logbookTags,
  logbookVersions,
} from "./schema";
import { teams, users } from "../../db/schema";
import { iso, isoRequired } from "../../core/iso";
import { mayAddAddendum, mayChangeImpact, ownerTeamIds } from "./entries";
import { clipText } from "./text";
import type { Actor } from "./rules";
import { getProcessSettings, processToday } from "./settings";

/** A person's name as the app shows it: the name, or the email without one. */
export const personName = (table: { name: AnyPgColumn; email: AnyPgColumn }) =>
  sql<string>`coalesce(nullif(trim(${table.name}), ''), ${table.email})`;

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/**
 * The words of a search as a PostgreSQL tsquery: every word must match, and
 * the last one may be the start of a word, so the search finds entries while
 * someone is still typing. Each word is quoted, so PostgreSQL's parser reads
 * it as in the text: example.org or 1.600 stays one word. Inside quotes only
 * ' and \ are special, and they never reach the query, nor does NUL.
 * Undefined when the search has no words.
 */
export function searchTsQuery(q: string): string | undefined {
  const words = q
    .replace(/['\\\0]/g, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, 20);
  if (!words.length) return undefined;
  return words.map((word, index) => `'${word}'${index === words.length - 1 ? ":*" : ""}`).join(" & ");
}

/** The words with English and German stemming and, for every other language, without. */
function textQuery(q: string): SQL | undefined {
  const query = searchTsQuery(q);
  return query
    ? sql`(to_tsquery('english', ${query}) || to_tsquery('german', ${query}) || to_tsquery('simple', ${query}))`
    : undefined;
}

/** Matches entries by number (LB-12) or by their words. */
function searchCondition(q: string): SQL {
  const number = parseEntryRef(q);
  const text = textQuery(q);
  return (
    or(
      number ? eq(logbookEntries.number, number) : undefined,
      text ? sql`${logbookEntries.searchVector} @@ ${text}` : undefined,
    ) ?? sql`false`
  );
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

const statusCondition = (status: NonNullable<TimelineQuery["status"]>): SQL => {
  switch (status) {
    case "open":
      return inArray(logbookEntries.status, ["feedback", "objection_round"]);
    case "decided":
      return or(
        eq(logbookEntries.status, "decided"),
        and(eq(logbookEntries.type, "decision"), eq(logbookEntries.status, "published")),
      )!;
    default:
      return eq(logbookEntries.status, status);
  }
};

/** When an entry counts as published for "Must read": a decided proposal from its decision. Needs the outcome joined. */
const publishedFor = sql`coalesce(${logbookOutcomes.createdAt}, ${logbookEntries.publishedAt})`;

/**
 * Large entries published in the last MUST_READ_DAYS days come first, unless
 * they are no longer in force: rejected, withdrawn or replaced. Never NULL.
 */
const pinned = sql<boolean>`coalesce(
  ${logbookEntries.impact} = 'large'
    and ${publishedFor} >= now() - make_interval(days => ${MUST_READ_DAYS})
    and ${logbookEntries.status} not in ('rejected', 'withdrawn')
    and ${logbookEntries.supersededById} is null,
  false)`;

async function namesByEntry(
  db: DbOrTx,
  entryIds: string[],
  kind: "tags" | "teams",
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (entryIds.length === 0) return map;
  const rows =
    kind === "tags"
      ? await db
          .select({ entryId: logbookEntryTags.entryId, name: logbookTags.name })
          .from(logbookEntryTags)
          .innerJoin(logbookTags, eq(logbookTags.id, logbookEntryTags.tagId))
          .where(inArray(logbookEntryTags.entryId, entryIds))
          .orderBy(asc(logbookTags.name))
      : await db
          .select({ entryId: logbookEntryTeams.entryId, name: teams.name })
          .from(logbookEntryTeams)
          .innerJoin(teams, eq(teams.id, logbookEntryTeams.teamId))
          .where(inArray(logbookEntryTeams.entryId, entryIds))
          .orderBy(asc(teams.name));
  for (const row of rows) map.set(row.entryId, [...(map.get(row.entryId) ?? []), row.name]);
  return map;
}

/**
 * Updates, decisions, learnings and proposals (open and closed), newest
 * first, with recent Large entries on top. Drafts never appear; they are
 * private to the proposer.
 */
export async function listTimeline(db: DbOrTx, filters: TimelineQuery): Promise<Timeline> {
  const conditions: SQL[] = [ne(logbookEntries.status, "draft")];
  if (filters.type) conditions.push(eq(logbookEntries.type, filters.type));
  if (filters.status) conditions.push(statusCondition(filters.status));
  if (filters.impact) conditions.push(eq(logbookEntries.impact, filters.impact));
  if (filters.reversibility) conditions.push(eq(logbookDecisions.reversibility, filters.reversibility));
  if (filters.how) conditions.push(eq(logbookDecisions.howDecided, filters.how));
  if (filters.team) conditions.push(eq(logbookEntries.teamId, filters.team));
  if (filters.affected) {
    conditions.push(
      sql`exists (select 1 from logbook_entry_teams et where et.entry_id = ${logbookEntries.id} and et.team_id = ${filters.affected})`,
    );
  }
  if (filters.tag) {
    conditions.push(
      sql`exists (select 1 from logbook_entry_tags et where et.entry_id = ${logbookEntries.id} and et.tag_id = ${filters.tag})`,
    );
  }
  if (filters.person) {
    conditions.push(
      or(
        eq(logbookEntries.authorId, filters.person),
        eq(logbookDecisions.deciderId, filters.person),
        eq(logbookOutcomes.decidedById, filters.person),
        sql`exists (select 1 from logbook_participants p where p.entry_id = ${logbookEntries.id} and p.user_id = ${filters.person} and p.removed_at is null)`,
      )!,
    );
  }
  if (filters.from || filters.to) {
    // Dates are calendar days in the process time zone.
    const { timeZone } = await getProcessSettings(db);
    if (filters.from)
      conditions.push(
        sql`${logbookEntries.publishedAt} >= (${filters.from}::date)::timestamp at time zone ${timeZone}`,
      );
    if (filters.to)
      conditions.push(
        sql`${logbookEntries.publishedAt} < (${filters.to}::date + 1)::timestamp at time zone ${timeZone}`,
      );
  }
  if (filters.q) conditions.push(searchCondition(filters.q));

  const page = filters.page ?? 1;
  const author = alias(users, "author");
  const decider = alias(users, "decider");
  const rows = await db
    .select({
      id: logbookEntries.id,
      number: logbookEntries.number,
      type: logbookEntries.type,
      status: logbookEntries.status,
      title: logbookEntries.title,
      summary: logbookEntries.summary,
      impact: logbookEntries.impact,
      pinned,
      publishedAt: logbookEntries.publishedAt,
      editedAt: logbookEntries.editedAt,
      supersededById: logbookEntries.supersededById,
      team: teams.name,
      author: personName(author),
      isProposal: sql<boolean>`${logbookProposals.entryId} is not null`,
      decidedOn: logbookOutcomes.decidedOn,
      decider: personName(decider),
      deciderId: logbookDecisions.deciderId,
      reversibility: logbookDecisions.reversibility,
      feedbackDeadline: logbookProposals.feedbackDeadline,
      objectionDeadline: logbookProposals.objectionDeadline,
    })
    .from(logbookEntries)
    .leftJoin(teams, eq(teams.id, logbookEntries.teamId))
    .innerJoin(author, eq(author.id, logbookEntries.authorId))
    .leftJoin(logbookOutcomes, eq(logbookOutcomes.entryId, logbookEntries.id))
    .leftJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
    .leftJoin(decider, eq(decider.id, logbookDecisions.deciderId))
    .leftJoin(logbookProposals, eq(logbookProposals.entryId, logbookEntries.id))
    .where(and(...conditions))
    .orderBy(desc(pinned), desc(logbookEntries.publishedAt), desc(logbookEntries.number))
    .limit(TIMELINE_PAGE_SIZE + 1)
    .offset((page - 1) * TIMELINE_PAGE_SIZE);

  const items = rows.slice(0, TIMELINE_PAGE_SIZE);
  const ids = items.map((item) => item.id);
  const [tags, affected] = await Promise.all([namesByEntry(db, ids, "tags"), namesByEntry(db, ids, "teams")]);
  return {
    items: items.map((item) => ({
      id: item.id,
      number: item.number,
      type: item.type,
      status: item.status,
      title: item.title,
      summary: item.summary,
      impact: item.impact,
      pinned: item.pinned,
      publishedAt: iso(item.publishedAt),
      editedAt: iso(item.editedAt),
      superseded: item.supersededById !== null,
      team: item.team,
      author: item.author,
      isProposal: item.isProposal,
      decidedOn: item.decidedOn,
      decider: item.deciderId ? item.decider : null,
      reversibility: item.reversibility,
      feedbackDeadline: item.feedbackDeadline,
      objectionDeadline: item.objectionDeadline,
      tags: tags.get(item.id) ?? [],
      affectedTeams: affected.get(item.id) ?? [],
    })),
    page,
    hasMore: rows.length > TIMELINE_PAGE_SIZE,
  };
}

/** Large decisions decided or logged in the last MUST_READ_DAYS days and still in force: the overview card. */
export async function listImportantDecisions(db: DbOrTx, limit = 5): Promise<ImportantDecisions> {
  const rows = await db
    .select({
      id: logbookEntries.id,
      number: logbookEntries.number,
      title: logbookEntries.title,
      summary: logbookEntries.summary,
      team: teams.name,
      at: sql<Date>`${publishedFor}`.mapWith(logbookEntries.publishedAt),
    })
    .from(logbookEntries)
    .innerJoin(logbookOutcomes, eq(logbookOutcomes.entryId, logbookEntries.id))
    .leftJoin(teams, eq(teams.id, logbookEntries.teamId))
    .where(
      and(
        eq(logbookEntries.type, "decision"),
        eq(logbookEntries.impact, "large"),
        inArray(logbookEntries.status, ["decided", "published"]),
        isNull(logbookEntries.supersededById),
        sql`${publishedFor} >= now() - make_interval(days => ${MUST_READ_DAYS})`,
      ),
    )
    .orderBy(desc(publishedFor), desc(logbookEntries.number))
    .limit(limit);
  return {
    items: rows.map((row) => ({ ...row, at: isoRequired(row.at) })),
  };
}

/** A decision for the morning brief. */
export type NewDecision = {
  id: string;
  number: number;
  title: string;
  summary: string;
  impact: Impact | null;
  team: string | null;
};

/**
 * Decisions decided or logged after `since` and still in force, for the
 * morning brief: large ones first, then the newest.
 */
export async function listDecisionsSince(db: DbOrTx, since: Date, limit = 10): Promise<NewDecision[]> {
  return db
    .select({
      id: logbookEntries.id,
      number: logbookEntries.number,
      title: logbookEntries.title,
      summary: logbookEntries.summary,
      impact: logbookEntries.impact,
      team: teams.name,
    })
    .from(logbookEntries)
    .innerJoin(logbookOutcomes, eq(logbookOutcomes.entryId, logbookEntries.id))
    .leftJoin(teams, eq(teams.id, logbookEntries.teamId))
    .where(
      and(
        eq(logbookEntries.type, "decision"),
        inArray(logbookEntries.status, ["decided", "published"]),
        isNull(logbookEntries.supersededById),
        sql`${publishedFor} > ${since.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(
      sql`case ${logbookEntries.impact} when 'large' then 0 when 'medium' then 1 else 2 end`,
      desc(publishedFor),
      desc(logbookEntries.number),
    )
    .limit(limit);
}

// ---------------------------------------------------------------------------
// Form and filter options, pickers, tags
// ---------------------------------------------------------------------------

export async function getOptions(db: DbOrTx, actor: Actor, now = new Date()): Promise<LogbookOptions> {
  const [teamRows, tagRows, people, owner, today] = await Promise.all([
    db
      .select({ id: teams.id, name: teams.name, active: teams.isActive })
      .from(teams)
      .orderBy(asc(teams.name)),
    db
      .select({ id: logbookTags.id, name: logbookTags.name, active: logbookTags.isActive })
      .from(logbookTags)
      .orderBy(asc(logbookTags.name)),
    db
      .select({ id: users.id, name: personName(users) })
      .from(users)
      .where(isNotNull(users.role))
      .orderBy(asc(personName(users))),
    ownerTeamIds(db, actor),
    processToday(db, now),
  ]);
  return { teams: teamRows, tags: tagRows, people, ownerTeamIds: owner, today };
}

/**
 * Entries for the "Related entries" and "Supersedes" pickers: published
 * updates, learnings and decisions, and decided proposals. `supersedable`
 * limits results to decisions that are not replaced yet.
 */
export async function searchEntriesForPicker(
  db: DbOrTx,
  options: { q?: string; supersedable?: boolean; excludeId?: string; limit?: number },
): Promise<PickerEntry[]> {
  const conditions: SQL[] = [inArray(logbookEntries.status, ["published", "decided"])];
  if (options.q) conditions.push(searchCondition(options.q));
  if (options.supersedable)
    conditions.push(eq(logbookEntries.type, "decision"), isNull(logbookEntries.supersededById));
  if (options.excludeId) conditions.push(ne(logbookEntries.id, options.excludeId));
  return db
    .select({
      id: logbookEntries.id,
      number: logbookEntries.number,
      title: logbookEntries.title,
      type: logbookEntries.type,
    })
    .from(logbookEntries)
    .where(and(...conditions))
    .orderBy(desc(logbookEntries.publishedAt), desc(logbookEntries.number))
    .limit(options.limit ?? 20);
}

/** All tags with the number of entries that use them, for the admin page. */
export async function listTagsWithUsage(db: DbOrTx): Promise<TagList> {
  const rows = await db
    .select({
      id: logbookTags.id,
      name: logbookTags.name,
      active: logbookTags.isActive,
      entries: count(logbookEntryTags.entryId),
    })
    .from(logbookTags)
    .leftJoin(logbookEntryTags, eq(logbookEntryTags.tagId, logbookTags.id))
    .groupBy(logbookTags.id)
    .orderBy(asc(logbookTags.name));
  return { items: rows };
}

// ---------------------------------------------------------------------------
// Entry detail
// ---------------------------------------------------------------------------

export interface EntryRow {
  entry: typeof logbookEntries.$inferSelect;
  isProposal: boolean;
  deciderId: string | null;
}

/** An entry by its number. Drafts exist only for their author. */
export async function findEntry(db: DbOrTx, number: number, viewerId: string): Promise<EntryRow | undefined> {
  const [row] = await db
    .select({
      entry: logbookEntries,
      isProposal: sql<boolean>`${logbookProposals.entryId} is not null`,
      deciderId: logbookDecisions.deciderId,
    })
    .from(logbookEntries)
    .leftJoin(logbookProposals, eq(logbookProposals.entryId, logbookEntries.id))
    .leftJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
    .where(eq(logbookEntries.number, number));
  if (!row) return undefined;
  if (row.entry.status === "draft" && row.entry.authorId !== viewerId) return undefined;
  return row;
}

/** Everything the entry page shows besides the proposal. */
export async function getEntryDetail(db: DbOrTx, row: EntryRow, viewer: Actor): Promise<EntryDetailBase> {
  const e = row.entry;
  const author = alias(users, "author");
  const decider = alias(users, "decider");
  const decidedBy = alias(users, "decided_by");
  const supersedes = alias(logbookEntries, "supersedes");
  const supersededBy = alias(logbookEntries, "superseded_by");
  const [[base], tags, affectedTeams, related, [decisionRow], [outcomeRow], involved, addenda] =
    await Promise.all([
      db
        .select({
          teamId: teams.id,
          teamName: teams.name,
          authorName: personName(author),
          pinned,
          supersedesId: supersedes.id,
          supersedesNumber: supersedes.number,
          supersedesTitle: supersedes.title,
          supersededByNumber: supersededBy.number,
          supersededByTitle: supersededBy.title,
        })
        .from(logbookEntries)
        .innerJoin(author, eq(author.id, logbookEntries.authorId))
        .leftJoin(teams, eq(teams.id, logbookEntries.teamId))
        .leftJoin(logbookOutcomes, eq(logbookOutcomes.entryId, logbookEntries.id))
        .leftJoin(supersedes, eq(supersedes.id, logbookEntries.supersedesId))
        .leftJoin(supersededBy, eq(supersededBy.id, logbookEntries.supersededById))
        .where(eq(logbookEntries.id, e.id)),
      db
        .select({ id: logbookTags.id, name: logbookTags.name })
        .from(logbookEntryTags)
        .innerJoin(logbookTags, eq(logbookTags.id, logbookEntryTags.tagId))
        .where(eq(logbookEntryTags.entryId, e.id))
        .orderBy(asc(logbookTags.name)),
      db
        .select({ id: teams.id, name: teams.name })
        .from(logbookEntryTeams)
        .innerJoin(teams, eq(teams.id, logbookEntryTeams.teamId))
        .where(eq(logbookEntryTeams.entryId, e.id))
        .orderBy(asc(teams.name)),
      db
        .select({ id: logbookEntries.id, number: logbookEntries.number, title: logbookEntries.title })
        .from(logbookRelations)
        .innerJoin(logbookEntries, eq(logbookEntries.id, logbookRelations.relatedEntryId))
        .where(eq(logbookRelations.entryId, e.id))
        .orderBy(desc(logbookEntries.number)),
      db
        .select({ decision: logbookDecisions, deciderName: personName(decider) })
        .from(logbookDecisions)
        .innerJoin(decider, eq(decider.id, logbookDecisions.deciderId))
        .where(eq(logbookDecisions.entryId, e.id)),
      db
        .select({ outcome: logbookOutcomes, decidedByName: personName(decidedBy) })
        .from(logbookOutcomes)
        .innerJoin(decidedBy, eq(decidedBy.id, logbookOutcomes.decidedById))
        .where(eq(logbookOutcomes.entryId, e.id)),
      db
        .select({ id: users.id, name: personName(users) })
        .from(logbookParticipants)
        .innerJoin(users, eq(users.id, logbookParticipants.userId))
        .where(
          and(
            eq(logbookParticipants.entryId, e.id),
            eq(logbookParticipants.role, "involved"),
            isNull(logbookParticipants.removedAt),
          ),
        )
        .orderBy(asc(personName(users))),
      db
        .select({
          id: logbookAddenda.id,
          text: logbookAddenda.text,
          createdAt: logbookAddenda.createdAt,
          authorId: users.id,
          authorName: personName(users),
        })
        .from(logbookAddenda)
        .innerJoin(users, eq(users.id, logbookAddenda.authorId))
        .where(eq(logbookAddenda.entryId, e.id))
        .orderBy(asc(logbookAddenda.createdAt)),
    ]);
  const deciderId = decisionRow?.decision.deciderId ?? null;
  const access = { type: e.type, status: e.status, authorId: e.authorId, deciderId };

  return {
    id: e.id,
    number: e.number,
    type: e.type,
    status: e.status,
    title: e.title,
    summary: e.summary,
    body: e.body,
    rationale: e.rationale,
    impact: e.impact,
    pinned: base?.pinned ?? false,
    team: base?.teamId ? { id: base.teamId, name: base.teamName ?? "" } : null,
    author: { id: e.authorId, name: base?.authorName ?? "" },
    links: e.links,
    tags,
    affectedTeams,
    related,
    supersedes:
      base?.supersedesId && base.supersedesNumber !== null
        ? { id: base.supersedesId, number: base.supersedesNumber, title: base.supersedesTitle ?? "" }
        : null,
    supersededBy:
      base?.supersededByNumber != null
        ? { number: base.supersededByNumber, title: base.supersededByTitle ?? "" }
        : null,
    createdAt: isoRequired(e.createdAt),
    submittedAt: iso(e.submittedAt),
    publishedAt: iso(e.publishedAt),
    editedAt: iso(e.editedAt),
    isProposal: row.isProposal,
    decision: decisionRow
      ? {
          reversibility: decisionRow.decision.reversibility,
          reversibilityReason: decisionRow.decision.reversibilityReason,
          decider: { id: decisionRow.decision.deciderId, name: decisionRow.deciderName },
          howDecided: decisionRow.decision.howDecided,
          effectiveDate: decisionRow.decision.effectiveDate,
          reviewDate: decisionRow.decision.reviewDate,
        }
      : null,
    outcome: outcomeRow
      ? {
          result: outcomeRow.outcome.result,
          finalText: outcomeRow.outcome.finalText,
          objectionHandling: outcomeRow.outcome.objectionHandling,
          decidedBy: { id: outcomeRow.outcome.decidedById, name: outcomeRow.decidedByName },
          decidedOn: outcomeRow.outcome.decidedOn,
        }
      : null,
    involved,
    addenda: addenda.map((a) => ({
      id: a.id,
      text: a.text,
      createdAt: isoRequired(a.createdAt),
      author: { id: a.authorId, name: a.authorName },
    })),
    may: {
      edit: e.type !== "decision" && e.status === "published" && e.authorId === viewer.personId,
      addAddendum: mayAddAddendum(viewer, access),
      changeImpact: mayChangeImpact(viewer, access),
    },
  };
}

/** The current values of an update or learning, for its edit form. */
export async function getNoteValues(db: DbOrTx, entryId: string): Promise<NoteValues | undefined> {
  const [[current], tags, affectedTeams, related] = await Promise.all([
    db.select().from(logbookEntries).where(eq(logbookEntries.id, entryId)),
    db
      .select({ id: logbookEntryTags.tagId })
      .from(logbookEntryTags)
      .where(eq(logbookEntryTags.entryId, entryId)),
    db
      .select({ id: logbookEntryTeams.teamId })
      .from(logbookEntryTeams)
      .where(eq(logbookEntryTeams.entryId, entryId)),
    relatedOf(db, entryId),
  ]);
  if (!current || current.type === "decision") return undefined;
  return {
    type: current.type,
    title: current.title,
    summary: current.summary,
    body: current.body,
    rationale: current.rationale,
    impact: current.impact,
    teamId: current.teamId,
    tagIds: tags.map((t) => t.id),
    affectedTeamIds: affectedTeams.map((t) => t.id),
    links: current.links,
    related,
  };
}

function relatedOf(db: DbOrTx, entryId: string) {
  return db
    .select({ id: logbookEntries.id, number: logbookEntries.number, title: logbookEntries.title })
    .from(logbookRelations)
    .innerJoin(logbookEntries, eq(logbookEntries.id, logbookRelations.relatedEntryId))
    .where(eq(logbookRelations.entryId, entryId))
    .orderBy(desc(logbookEntries.number));
}

/** The saved values of a draft, for its edit form. */
export async function getDraftValues(db: DbOrTx, entryId: string): Promise<DraftValues | undefined> {
  const supersedes = alias(logbookEntries, "supersedes");
  const [[row], participants, tags, affectedTeams, related] = await Promise.all([
    db
      .select({
        entry: logbookEntries,
        proposal: logbookProposals,
        decision: logbookDecisions,
        proposalText: logbookVersions.text,
        supersedesNumber: supersedes.number,
        supersedesTitle: supersedes.title,
      })
      .from(logbookEntries)
      .innerJoin(logbookProposals, eq(logbookProposals.entryId, logbookEntries.id))
      .innerJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
      .innerJoin(
        logbookVersions,
        and(eq(logbookVersions.entryId, logbookEntries.id), eq(logbookVersions.number, 1)),
      )
      .leftJoin(supersedes, eq(supersedes.id, logbookEntries.supersedesId))
      .where(eq(logbookEntries.id, entryId)),
    db
      .select({ userId: logbookParticipants.userId, role: logbookParticipants.role })
      .from(logbookParticipants)
      .where(and(eq(logbookParticipants.entryId, entryId), isNull(logbookParticipants.removedAt))),
    db
      .select({ id: logbookEntryTags.tagId })
      .from(logbookEntryTags)
      .where(eq(logbookEntryTags.entryId, entryId)),
    db
      .select({ id: logbookEntryTeams.teamId })
      .from(logbookEntryTeams)
      .where(eq(logbookEntryTeams.entryId, entryId)),
    relatedOf(db, entryId),
  ]);
  if (!row) return undefined;
  const { entry: e, proposal: p, decision: d } = row;
  return {
    title: e.title,
    question: p.question,
    // Without its own summary, a draft shows the question as its summary.
    summary: e.summary === clipText(p.question, SUMMARY_MAX) ? null : e.summary,
    body: e.body,
    proposalText: row.proposalText,
    impact: e.impact,
    reversibility: d.reversibility,
    reversibilityReason: d.reversibilityReason ?? "",
    deciderId: d.deciderId,
    consentGiverIds: participants.filter((x) => x.role === "consent_giver").map((x) => x.userId),
    feedbackGiverIds: participants.filter((x) => x.role === "feedback_giver").map((x) => x.userId),
    affectedTeamIds: affectedTeams.map((t) => t.id),
    teamId: e.teamId,
    tagIds: tags.map((t) => t.id),
    feedbackDeadline: p.feedbackDeadline,
    objectionPeriodDays: p.objectionPeriodDays,
    supersedes:
      e.supersedesId && row.supersedesNumber !== null
        ? { id: e.supersedesId, number: row.supersedesNumber, title: row.supersedesTitle ?? "" }
        : null,
    reviewDate: d.reviewDate,
    links: e.links,
    related,
  };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

/** Revisions (updates and learnings), proposal versions and the recorded events of an entry, oldest first. */
export async function getEntryHistory(db: DbOrTx, entryId: string): Promise<EntryHistory> {
  const editor = alias(users, "editor");
  const actor = alias(users, "actor");
  const [revisions, versions, events] = await Promise.all([
    db
      .select({ revision: logbookRevisions, editorName: personName(editor) })
      .from(logbookRevisions)
      .innerJoin(editor, eq(editor.id, logbookRevisions.editedById))
      .where(eq(logbookRevisions.entryId, entryId))
      .orderBy(asc(logbookRevisions.revision)),
    db
      .select({
        number: logbookVersions.number,
        text: logbookVersions.text,
        changeNote: logbookVersions.changeNote,
        createdAt: logbookVersions.createdAt,
        author: personName(users),
      })
      .from(logbookVersions)
      .innerJoin(users, eq(users.id, logbookVersions.createdById))
      .where(eq(logbookVersions.entryId, entryId))
      .orderBy(asc(logbookVersions.number)),
    db
      .select({
        id: logbookEvents.id,
        action: logbookEvents.action,
        payload: logbookEvents.payload,
        createdAt: logbookEvents.createdAt,
        actorId: logbookEvents.actorId,
        actorName: personName(actor),
      })
      .from(logbookEvents)
      .leftJoin(actor, eq(actor.id, logbookEvents.actorId))
      .where(eq(logbookEvents.entryId, entryId))
      .orderBy(asc(logbookEvents.createdAt), asc(logbookEvents.id)),
  ]);

  const teamIds = new Set<string>();
  const tagIds = new Set<string>();
  const entryIds = new Set<string>();
  const personIds = new Set<string>();
  for (const { action, payload } of events)
    for (const key of PERSON_KEYS[action] ?? []) {
      const id = textOf(payload?.[key]);
      if (id) personIds.add(id);
    }
  for (const { revision } of revisions) {
    if (revision.teamId) teamIds.add(revision.teamId);
    revision.affectedTeamIds.forEach((id) => teamIds.add(id));
    revision.tagIds.forEach((id) => tagIds.add(id));
    revision.relatedEntryIds.forEach((id) => entryIds.add(id));
  }
  const [teamRows, tagRows, entryRows, personRows] = await Promise.all([
    teamIds.size
      ? db
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(inArray(teams.id, [...teamIds]))
      : [],
    tagIds.size
      ? db
          .select({ id: logbookTags.id, name: logbookTags.name })
          .from(logbookTags)
          .where(inArray(logbookTags.id, [...tagIds]))
      : [],
    entryIds.size
      ? db
          .select({ id: logbookEntries.id, number: logbookEntries.number })
          .from(logbookEntries)
          .where(inArray(logbookEntries.id, [...entryIds]))
      : [],
    personIds.size
      ? db
          .select({ id: users.id, name: personName(users) })
          .from(users)
          .where(inArray(users.id, [...personIds]))
      : [],
  ]);
  const teamName = new Map(teamRows.map((t) => [t.id, t.name]));
  const personNames = new Map(personRows.map((p) => [p.id, p.name]));
  const tagName = new Map(tagRows.map((t) => [t.id, t.name]));
  const entryNumber = new Map(entryRows.map((r) => [r.id, r.number]));
  const names = (ids: string[], map: Map<string, string>) =>
    ids
      .map((id) => map.get(id))
      .filter((name): name is string => name !== undefined)
      .sort((a, b) => a.localeCompare(b));

  return {
    revisions: revisions.map(({ revision: r, editorName }) => ({
      revision: r.revision,
      type: r.type,
      title: r.title,
      summary: r.summary,
      body: r.body,
      rationale: r.rationale,
      impact: r.impact,
      team: r.teamId ? (teamName.get(r.teamId) ?? null) : null,
      tags: names(r.tagIds, tagName),
      affectedTeams: names(r.affectedTeamIds, teamName),
      links: r.links,
      related: r.relatedEntryIds
        .map((id) => entryNumber.get(id))
        .filter((n): n is number => n !== undefined)
        .sort((a, b) => a - b)
        .map((n) => `LB-${n}`),
      editor: editorName,
      createdAt: isoRequired(r.createdAt),
    })),
    versions: versions.map((v) => ({ ...v, createdAt: isoRequired(v.createdAt) })),
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      details: eventDetails(event.action, event.payload ?? {}, personNames),
      actor: event.actorId ? event.actorName : null,
      createdAt: isoRequired(event.createdAt),
    })),
  };
}

/** Payload keys that hold person ids, by event action. */
const PERSON_KEYS: Record<string, string[]> = {
  "proposal.participant_added": ["personId"],
  "proposal.participant_removed": ["personId", "replacedBy"],
  "proposal.decider_changed": ["from", "to"],
};

const textOf = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** An event's payload as the history shows it: person ids become names, nothing else is passed on. */
function eventDetails(
  action: string,
  payload: Record<string, unknown>,
  names: Map<string, string>,
): EventDetails {
  const personKeys = PERSON_KEYS[action] ?? [];
  const value = (key: string) => {
    const text = textOf(payload[key]);
    if (text === null || !personKeys.includes(key)) return text;
    return names.get(text) ?? null;
  };
  const version = payload.version;
  return {
    person: value("personId"),
    role: value("role"),
    replacement: value("replacedBy"),
    phase: value("phase"),
    from: value("from"),
    to: action === "proposal.objection_round_started" ? value("objectionDeadline") : value("to"),
    version: typeof version === "number" ? version : null,
    reason: value("reason"),
  };
}
