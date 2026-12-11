import type { GooglePermission, Provider } from "@hub/shared/api/connections";
import type { EmailList, MeetingList, SourceState, TaskList } from "@hub/shared/api/overview";
import type { Locale } from "@hub/shared/locale";
import { moduleActive } from "../../core/modules";
import { dayBounds, zoneOrUtc } from "../../core/time";
import { getDb } from "../../db/client";
import { AppError } from "../../http/errors";
import { emailPicker } from "../brief";
import {
  googleCalendarEntries,
  googleCalendarEntry,
  googleEmails,
  googleMeeting,
  googleMeetings,
  missingGooglePermissions,
  type CalendarEntry,
  type CalendarMeeting,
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
  if (!providerAvailable(provider)) return { state: "unavailable" };
  const connection = await getConnection(getDb(), person.id, provider);
  if (!connection) return { state: "not_connected" };
  if (connection.status !== "active") return { state: "reconnect" };
  if (permission && missingGooglePermissions(connection.scopes.split(" ")).includes(permission)) {
    return { state: "missing_permission" };
  }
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

/** Today's meetings in the person's main calendar, in their time zone, without the guests' addresses. */
export async function meetingsOf(person: Person, now = new Date()): Promise<MeetingList> {
  const timeZone = zoneOrUtc(person.timeZone);
  const { start, end } = dayBounds(now, timeZone);
  const meetings = await meetingsBetween(person, { start, end, timeZone });
  return { state: meetings.state, items: meetings.items.map(({ guests: _guests, ...meeting }) => meeting) };
}

/** The meetings in the person's main calendar from `start` until `end`, with the guests' addresses. */
export async function meetingsBetween(
  person: Person,
  range: { start: Date; end: Date; timeZone: string },
): Promise<{ state: SourceState; items: CalendarMeeting[] }> {
  const result = await read(person, "google", "calendar", (_, token) => googleMeetings(token, range));
  return result.state === "ok" ? { state: "ok", items: result.value } : { state: result.state, items: [] };
}

/** The events of the person's main calendar between two instants, for Meetings. */
export async function calendarEntriesOf(
  person: Person,
  range: { start: Date; end: Date },
): Promise<{ state: SourceState; items: CalendarEntry[] }> {
  const result = await read(person, "google", "calendar", (_, token) => googleCalendarEntries(token, range));
  return result.state === "ok" ? { state: "ok", items: result.value } : { state: result.state, items: [] };
}

/** One event of the person's main calendar, for Meetings; null when it is not there. */
export async function calendarEntryOf(
  person: Person,
  eventId: string,
): Promise<{ state: SourceState; entry: CalendarEntry | null }> {
  const result = await read(person, "google", "calendar", (_, token) => googleCalendarEntry(token, eventId));
  return result.state === "ok" ? { state: "ok", entry: result.value } : { state: result.state, entry: null };
}

/** One meeting of the person's main calendar with its description (meeting prep). */
export async function meetingOf(person: Person, id: string) {
  return read(person, "google", "calendar", (_, token) => googleMeeting(token, id));
}

/** How many important emails the overview shows. */
const EMAILS_SHOWN = 10;
/** How many unread emails the AI model judges at most. */
const EMAIL_CANDIDATES = 30;

/**
 * The person's important emails of the last day. For people who use the
 * morning brief, the AI model picks them from their unread emails (the brief's
 * module decides who may); for everyone else Gmail's marker does, and also
 * when the model fails or, unless `waitForAi`, takes too long.
 */
export async function emailsOf(person: Person, options: { waitForAi?: boolean } = {}): Promise<EmailList> {
  const picker = (await moduleActive(getDb(), "brief")) ? await emailPicker(person) : null;
  const result = await read(person, "google", "email", (connection, token) =>
    googleEmails(token, connection.accountName, picker ? "unread" : "important"),
  );
  if (result.state !== "ok") return { state: result.state, items: [], pickedBy: "gmail" };
  const candidates = result.value;
  if (picker) {
    const picked = await picker(candidates.slice(0, EMAIL_CANDIDATES), { wait: options.waitForAi });
    if (picked) return { state: "ok", items: picked.slice(0, EMAILS_SHOWN), pickedBy: "ai" };
  }
  const important = candidates.filter((candidate) => candidate.gmailImportant);
  return {
    state: "ok",
    items: (picker ? important : candidates).slice(0, EMAILS_SHOWN).map((candidate) => candidate.email),
    pickedBy: "gmail",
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
