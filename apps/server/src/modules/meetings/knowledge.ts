import { asc, eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { users } from "../../db/schema";
import type { KnowledgeSource } from "../../knowledge/source";
import { logPath } from "./commands";
import { isWritten } from "./rules";
import { meetingAttendees, meetingDecisions, meetings, meetingTasks } from "./schema";

/**
 * Meeting logs in the shared index, for every member: the notes, decisions
 * and tasks, and the names of the meeting's people from the organization
 * (other people are only counted). A log nothing is written in stays out.
 * Every change queues its log (`commands.ts`).
 */
export const meetingsKnowledge: KnowledgeSource = {
  version: 1,

  async document(db: DbOrTx, key: string) {
    const [log] = await db.select().from(meetings).where(eq(meetings.id, key));
    if (!log) return null;
    const [attendees, decisions, tasks] = await Promise.all([
      db
        .select({
          name: meetingAttendees.name,
          email: meetingAttendees.email,
          internal: meetingAttendees.internal,
        })
        .from(meetingAttendees)
        .where(eq(meetingAttendees.meetingId, key))
        .orderBy(asc(meetingAttendees.name)),
      db
        .select({ text: meetingDecisions.text })
        .from(meetingDecisions)
        .where(eq(meetingDecisions.meetingId, key))
        .orderBy(asc(meetingDecisions.createdAt)),
      db
        .select({ title: meetingTasks.title, assignee: users.name })
        .from(meetingTasks)
        .leftJoin(users, eq(users.id, meetingTasks.assigneeId))
        .where(eq(meetingTasks.meetingId, key))
        .orderBy(asc(meetingTasks.createdAt)),
    ]);
    const written = {
      notes: log.notes,
      transcript: log.transcript !== "",
      decisions: decisions.length,
      tasks: tasks.length,
    };
    // The transcript itself stays out of search: the notes, decisions and tasks are what came out of it.
    if (!isWritten(written)) return null;
    const internal = attendees.filter((attendee) => attendee.internal);
    const external = attendees.length - internal.length;
    const date = log.startsAt.toISOString().slice(0, 10);
    const people = internal.map((attendee) => attendee.name?.trim() || attendee.email);
    return {
      type: "meeting",
      ref: null,
      title: log.title,
      path: logPath(log.id),
      summary: [
        `Meeting log of ${date}`,
        people.length > 0 ? `with ${people.join(", ")}` : null,
        external > 0 ? `and ${external} external` : null,
      ]
        .filter(Boolean)
        .join(" "),
      body: [
        log.notes,
        decisions.length > 0
          ? `Decisions:\n${decisions.map((decision) => `- ${decision.text}`).join("\n")}`
          : "",
        tasks.length > 0
          ? `Tasks:\n${tasks.map((task) => `- ${task.title}${task.assignee ? ` (${task.assignee})` : ""}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      status: null,
      date: log.startsAt,
      metadata: { people, decisions: decisions.length, tasks: tasks.length },
      // Every member reads every log.
      readers: "everyone",
    };
  },

  async keys(db: DbOrTx) {
    const rows = await db.select({ id: meetings.id }).from(meetings);
    return rows.map((row) => row.id);
  },
};
