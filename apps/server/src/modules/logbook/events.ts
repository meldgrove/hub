import type { DbOrTx } from "../../db/client";
import { noteChanged } from "../../knowledge/source";
import { logbookEvents } from "./schema";

/** What can happen to an entry; the history page names each. */
export type EventAction =
  | "entry.published"
  | "entry.edited"
  | "entry.superseded"
  | "entry.addendum_added"
  | "entry.impact_changed"
  | "proposal.submitted"
  | "proposal.version_added"
  | "proposal.question_asked"
  | "proposal.question_answered"
  | "proposal.feedback_given"
  | "proposal.go_given"
  | "proposal.go_withdrawn"
  | "proposal.objection_raised"
  | "proposal.objection_resolved"
  | "proposal.objection_round_started"
  | "proposal.deadline_extended"
  | "proposal.type_changed"
  | "proposal.participant_added"
  | "proposal.participant_removed"
  | "proposal.decider_changed"
  | "proposal.decided"
  | "proposal.rejected"
  | "proposal.withdrawn";

/**
 * Records an event on an entry. `payload` holds ids, dates and short values,
 * never long texts. Every change of an entry records one, so this also
 * queues the entry for the search index.
 */
export async function recordEvent(
  db: DbOrTx,
  event: { actorId: string | null; entryId: string; action: EventAction; payload?: Record<string, unknown> },
) {
  await db.insert(logbookEvents).values({
    actorId: event.actorId,
    entryId: event.entryId,
    action: event.action,
    payload: event.payload ?? {},
  });
  await noteChanged(db, "logbook", event.entryId);
}
