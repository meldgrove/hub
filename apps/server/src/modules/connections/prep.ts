import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { MeetingPrep } from "@hub/shared/api/overview";
import { formatTaskRef } from "@hub/shared/api/projects";
import { moduleActive } from "../../core/modules";
import { getDb, type DbOrTx } from "../../db/client";
import { teams, users, userTeams } from "../../db/schema";
import { personViewer } from "../../knowledge/readers";
import { strongMatches } from "../../knowledge/search";
import { openTasksBetween } from "../projects";
import type { CalendarEvent } from "./google";

/*
 * Meeting prep ("Prepared for you"): what the Hub has ready for a meeting
 * with others, from its guests, title and description. Read when the person
 * looks; the event's addresses and description are never stored, logged or
 * sent to the AI model.
 */

/** How many decisions and pages prep shows at most. */
const MOST = 3;
/** How much of a description the search reads. */
const DESCRIPTION_CHARS = 2000;

/** The Hub people (with access) among the addresses, by address. */
export async function hubPeople(
  db: DbOrTx,
  emails: readonly string[],
): Promise<Map<string, { id: string; name: string }>> {
  if (emails.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(inArray(users.email, [...emails]), isNotNull(users.role)));
  return new Map(rows.map((row) => [row.email, { id: row.id, name: row.name || row.email }]));
}

/**
 * Who is coming besides the person: Hub people with their active teams;
 * everyone else only by the domain of their address, until a CRM knows them.
 */
async function whoIsComing(
  db: DbOrTx,
  personId: string,
  emails: readonly string[],
): Promise<Pick<MeetingPrep, "people" | "guests">> {
  const found = await hubPeople(db, emails);
  const people = [...found.values()].filter((person) => person.id !== personId);
  const memberships =
    people.length > 0
      ? await db
          .select({ userId: userTeams.userId, team: teams.name })
          .from(userTeams)
          .innerJoin(teams, eq(teams.id, userTeams.teamId))
          .where(
            and(
              inArray(
                userTeams.userId,
                people.map((person) => person.id),
              ),
              eq(teams.isActive, true),
            ),
          )
      : [];
  const domains = new Map<string, number>();
  for (const email of emails) {
    if (found.has(email)) continue;
    const domain = email.split("@")[1] ?? email;
    domains.set(domain, (domains.get(domain) ?? 0) + 1);
  }
  return {
    people: people
      .map((person) => ({
        id: person.id,
        name: person.name,
        teams: memberships
          .filter((membership) => membership.userId === person.id)
          .map((membership) => membership.team)
          .sort(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    guests: [...domains]
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)),
  };
}

/**
 * A description as plain text: Google keeps some as HTML. The tag pattern
 * excludes `<` so that it runs in linear time; `[^>]*` rescanned the rest
 * of the text at every `<` of a long description.
 */
function plain(description: string): string {
  return description
    .replace(/<[^<>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DESCRIPTION_CHARS);
}

/** The addresses of the others invited (no rooms). */
const othersOf = (meeting: CalendarEvent) =>
  meeting.attendees.flatMap((attendee) => (attendee.self ? [] : [attendee.email]));

/** Everything prepared for the person's meeting. */
export async function prepFor(
  personId: string,
  meeting: CalendarEvent,
  description: string,
  signal: AbortSignal,
): Promise<MeetingPrep> {
  const db = getDb();
  const { people, guests } = await whoIsComing(db, personId, othersOf(meeting));
  const viewer = await personViewer(db, personId);
  const text = { title: meeting.title ?? "", body: plain(description) };
  const [tasks, { decisions, pages }] = await Promise.all([
    (await moduleActive(db, "projects"))
      ? openTasksBetween(
          db,
          personId,
          people.map((person) => person.id),
        )
      : [],
    strongMatches(
      db,
      viewer,
      text,
      {
        decisions: { sources: ["logbook"], types: ["decision"] },
        pages: { sources: ["handbook"], types: null },
      },
      MOST,
      signal,
    ),
  ]);
  return {
    people,
    guests,
    tasks: tasks.map((task) => {
      const ref = formatTaskRef(task.number);
      return {
        ref,
        title: task.title,
        url: `/projects/tasks/${ref}`,
        assignee: task.assignee?.name ?? null,
        yours: task.assignee?.id === personId,
        due: task.dueDate,
      };
    }),
    decisions: decisions.map((hit) => ({ ref: hit.ref, title: hit.title, url: hit.path })),
    pages: pages.map((hit) => ({ ref: hit.ref, title: hit.title, url: hit.path })),
  };
}

/**
 * How many open Projects tasks are between the person and the Hub people
 * invited to each meeting, by meeting (Coming up).
 */
export async function openTasksPerMeeting(
  personId: string,
  meetings: readonly CalendarEvent[],
): Promise<Map<string, number>> {
  const db = getDb();
  if (meetings.length === 0 || !(await moduleActive(db, "projects"))) return new Map();
  const found = await hubPeople(db, [...new Set(meetings.flatMap(othersOf))]);
  const others = [...new Set([...found.values()].map((person) => person.id))].filter((id) => id !== personId);
  const tasks = await openTasksBetween(db, personId, others);
  const counts = new Map<string, number>();
  for (const meeting of meetings) {
    const ids = new Set(othersOf(meeting).flatMap((email) => found.get(email)?.id ?? []));
    const count = tasks.filter(
      (task) => ids.has(task.createdBy) || (task.assignee !== null && ids.has(task.assignee.id)),
    ).length;
    if (count > 0) counts.set(meeting.id, count);
  }
  return counts;
}
