import { eq, ne, sql } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { teams } from "../../db/schema";
import type { KnowledgeSource } from "../../knowledge/source";
import { logbookDecisions, logbookEntries } from "./schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Logbook in the shared index: every entry except drafts, as every
 * member sees it on its page. The key is the entry's ID; `recordEvent`
 * queues an entry at each change.
 */
export const logbookKnowledge: KnowledgeSource = {
  version: 2,

  async document(db: DbOrTx, key: string) {
    if (!UUID.test(key)) return null;
    const [row] = await db
      .select({
        number: logbookEntries.number,
        type: logbookEntries.type,
        status: logbookEntries.status,
        title: logbookEntries.title,
        summary: logbookEntries.summary,
        searchText: logbookEntries.searchText,
        impact: logbookEntries.impact,
        team: teams.name,
        teamId: logbookEntries.teamId,
        supersededBy: logbookEntries.supersededById,
        effectiveDate: logbookDecisions.effectiveDate,
        date: sql<Date>`coalesce(${logbookEntries.editedAt}, ${logbookEntries.publishedAt}, ${logbookEntries.submittedAt}, ${logbookEntries.createdAt})`.mapWith(
          logbookEntries.createdAt,
        ),
      })
      .from(logbookEntries)
      .leftJoin(teams, eq(teams.id, logbookEntries.teamId))
      .leftJoin(logbookDecisions, eq(logbookDecisions.entryId, logbookEntries.id))
      .where(eq(logbookEntries.id, key));
    if (!row || row.status === "draft") return null;
    const ref = `LB-${row.number}`;
    return {
      type: row.type,
      ref,
      title: row.title,
      path: `/logbook/${ref}`,
      summary: row.summary,
      // Details, rationale, the proposal's question and latest text, the decision text and addenda.
      body: row.searchText,
      status: row.status,
      date: row.date,
      search: { teamId: row.teamId, supersededBy: row.supersededBy },
      metadata: {
        team: row.team,
        impact: row.impact,
        ...(row.effectiveDate ? { effectiveDate: row.effectiveDate } : {}),
      },
      // Every member reads every entry that is not a draft.
      readers: "everyone",
    };
  },

  async keys(db: DbOrTx) {
    const rows = await db
      .select({ id: logbookEntries.id })
      .from(logbookEntries)
      .where(ne(logbookEntries.status, "draft"));
    return rows.map((row) => row.id);
  },
};
