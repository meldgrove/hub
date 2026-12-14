import { createHash } from "node:crypto";
import type { GooglePermission, Provider } from "@hub/shared/api/connections";
import type { EmailList, InboxRevision, MeetingList, SourceState, TaskList } from "@hub/shared/api/overview";
import type { Locale } from "@hub/shared/locale";
import { moduleActive } from "../../core/modules";
import { dateIn, dayBounds, zoneOrUtc } from "../../core/time";
import { getDb } from "../../db/client";
import { AppError } from "../../http/errors";
import { emailPicker } from "../brief";
import { dismissedBy } from "./dismissals";
import {
  googleEmails,
  googleEvent,
  googleEvents,
  googleMessageIds,
  missingGooglePermissions,
  type CalendarEvent,
} from "./google";
import { ProviderAccessError, ProviderError, ProviderPermissionError } from "./http";
import { notionTasks } from "./notion";
import {
  getConnection,
  providerAvailable,
  updateDetails,
  withAccessToken,
  type StoredConnection,
} from "./store";

/** The person whose accounts are read. */
export type Person = { id: string; timeZone: string | null; locale: Locale };

const NAMES: Record<Provider, string> = { google: "Google", notion: "Notion" };

/** Local access checks only. Settings never fetch calendar events, emails or tasks. */
function access(
  provider: Provider,
  connection: StoredConnection | undefined,
  permission: GooglePermission | null,
): { state: Exclude<SourceState, "ok"> } | { state: "ok"; connection: StoredConnection } {
  if (!providerAvailable(provider)) return { state: "unavailable" };
  if (!connection) return { state: "not_connected" };
  if (connection.status !== "active") return { state: "reconnect" };
  if (permission && missingGooglePermissions(connection.scopes.split(" ")).includes(permission))
    return { state: "missing_permission" };
  return { state: "ok", connection };
}

export async function accountSourceStates(userId: string) {
  const db = getDb();
  const [google, notion] = await Promise.all([
    getConnection(db, userId, "google"),
    getConnection(db, userId, "notion"),
  ]);
  return {
    calendar: access("google", google, "calendar").state,
    gmail: access("google", google, "email").state,
    notion: access("notion", notion, null).state,
  };
}

/**
 * Reads one source of the person's day: the connection's state when it
 * cannot be read, or the result. A provider that does not answer is a 502.
 */
async function read<T>(
  person: Person,
  provider: Provider,
  permission: GooglePermission | null,
  call: (connection: StoredConnection, token: string) => Promise<T>,
): Promise<{ state: Exclude<SourceState, "ok"> } | { state: "ok"; value: T }> {
  const result = access(provider, await getConnection(getDb(), person.id, provider), permission);
  if (result.state !== "ok") return result;
  const { connection } = result;
  try {
    return { state: "ok", value: await withAccessToken(connection, (token) => call(connection, token)) };
  } catch (error) {
    if (error instanceof ProviderAccessError) return { state: "reconnect" };
    if (error instanceof ProviderPermissionError) return { state: "missing_permission" };
    if (error instanceof ProviderError) {
      throw new AppError(
        502,
        "provider_unavailable",
        `${NAMES[provider]} is not answering. Try again later.`,
      );
    }
    throw error;
  }
}

/**
 * The events of the person's main calendar that overlap `start` until `end`,
 * declined ones too; with `timeZone`, times come in that zone.
 */
export async function calendarOf(
  person: Person,
  range: { start: Date; end: Date; timeZone?: string },
): Promise<{ state: SourceState; items: CalendarEvent[]; complete: boolean }> {
  const result = await read(person, "google", "calendar", (_, token) => googleEvents(token, range));
  return result.state === "ok"
    ? { state: "ok", ...result.value }
    : { state: result.state, items: [], complete: false };
}

/** One event of the person's main calendar with its description; null when it is not there. */
export async function calendarEventOf(
  person: Person,
  eventId: string,
): Promise<{ state: SourceState; found: { event: CalendarEvent; description: string } | null }> {
  const result = await read(person, "google", "calendar", (_, token) => googleEvent(token, eventId));
  return result.state === "ok" ? { state: "ok", found: result.value } : { state: result.state, found: null };
}

/** Today's meetings in the person's main calendar, in their time zone, without declined ones and addresses. */
export async function meetingsOf(person: Person, now = new Date()): Promise<MeetingList> {
  const timeZone = zoneOrUtc(person.timeZone);
  const { date, start, end } = dayBounds(now, timeZone);
  const events = await calendarOf(person, { start, end, timeZone });
  return {
    state: events.state,
    ...(events.complete ? { completeDay: date } : {}),
    items: events.items.flatMap((event) =>
      event.response === "declined"
        ? []
        : [
            {
              id: event.id,
              title: event.title,
              start: event.start,
              end: event.end,
              allDay: event.allDay,
              location: event.location,
              joinUrl: event.joinUrl,
              url: event.url,
              attendees: event.attendees.length,
              withOthers: event.withOthers,
              response: event.response,
            },
          ],
    ),
  };
}

/** How many important emails the overview shows. */
const EMAILS_SHOWN = 10;
/** How many unread emails the AI model judges at most. */
const EMAIL_CANDIDATES = 30;

async function inbox(person: Person, connection: StoredConnection, token: string) {
  const picker = (await moduleActive(getDb(), "brief")) ? await emailPicker(person) : null;
  const ids = await googleMessageIds(token, picker ? "unread" : "important");
  const today = dateIn(new Date(), zoneOrUtc(person.timeZone));
  // Reuse a pick only for the same account, dismissals and AI permissions.
  const revision = createHash("sha256")
    .update(
      JSON.stringify([connection.id, connection.updatedAt, person.locale, today, picker?.emailPreviews, ids]),
    )
    .digest("base64url");
  return { ids, picker, revision };
}

/** Recheck the list without fetching previews or asking the model again. */
export async function inboxRevision(person: Person): Promise<InboxRevision> {
  const result = await read(person, "google", "email", (connection, token) =>
    inbox(person, connection, token),
  );
  return { revision: result.state === "ok" ? result.value.revision : null };
}

/**
 * The person's important emails of the last day. For people who include
 * Gmail in the morning brief, the AI model picks them from their unread emails (the brief's
 * module decides who may); for everyone else Gmail's marker does, and also
 * when the model fails or, unless `waitForAi`, takes too long.
 */
export async function emailsOf(person: Person, options: { waitForAi?: boolean } = {}): Promise<EmailList> {
  const result = await read(person, "google", "email", async (connection, token) => {
    const { ids, picker, revision } = await inbox(person, connection, token);
    const candidates = await googleEmails(token, connection.accountName, ids);
    const dismissed = dismissedBy(connection);
    return { candidates: candidates.filter(({ email }) => !dismissed(email)), picker, revision };
  });
  if (result.state !== "ok") return { state: result.state, items: [], pickedBy: "gmail" };
  const { candidates, picker, revision } = result.value;
  if (picker) {
    const picked = await picker.pick(candidates.slice(0, EMAIL_CANDIDATES), { wait: options.waitForAi });
    if (picked) return { state: "ok", items: picked.slice(0, EMAILS_SHOWN), pickedBy: "ai", revision };
  }
  const important = candidates.filter((candidate) => candidate.gmailImportant);
  return {
    state: "ok",
    items: (picker ? important : candidates).slice(0, EMAILS_SHOWN).map((candidate) => candidate.email),
    pickedBy: "gmail",
    // Let the next read retry a failed or late AI decision.
    revision: picker ? undefined : revision,
  };
}

/** The person's open Notion tasks. */
export async function tasksOf(person: Person): Promise<TaskList> {
  const result = await read(person, "notion", null, async (connection, token) => {
    const known = Array.isArray(connection.details.taskSources)
      ? connection.details.taskSources.filter((id): id is string => typeof id === "string")
      : [];
    const found = await notionTasks(token, known);
    const same = found.sources.length === known.length && found.sources.every((id) => known.includes(id));
    if (!same)
      await updateDetails(getDb(), connection.id, { ...connection.details, taskSources: found.sources });
    return found;
  });
  return result.state === "ok"
    ? { state: "ok", items: result.value.tasks, sources: result.value.sources.length }
    : { state: result.state, items: [], sources: 0 };
}
