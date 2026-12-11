import { decodeJwt } from "jose";
import type { Email, Meeting } from "@hub/shared/api/overview";
import type { GooglePermission } from "@hub/shared/api/connections";
import { config } from "../../config";
import {
  oauthErrorCode,
  ProviderAccessError,
  ProviderError,
  providerFetch,
  providerJson,
  type TokenSet,
} from "./http";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1";

/** Read-only scopes, one per permission the overview needs. */
export const GOOGLE_SCOPES: Record<GooglePermission, string> = {
  calendar: "https://www.googleapis.com/auth/calendar.events.readonly",
  email: "https://www.googleapis.com/auth/gmail.readonly",
};

function client() {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = config();
  if (!id || !secret) throw new Error("Google is not set up");
  return { id, secret };
}

/** Where the person grants the Hub read access to their calendar and Gmail. */
export function googleAuthorizeUrl(input: {
  state: string;
  codeChallenge: string;
  redirectUri: string;
  loginHint: string;
}): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: client().id,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: ["openid", "email", ...Object.values(GOOGLE_SCOPES)].join(" "),
    // A refresh token, so the Hub can read while the person is away (the morning brief).
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    login_hint: input.loginHint,
  }).toString();
  return url.toString();
}

type TokenAnswer = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
};

async function tokenRequest(body: Record<string, string>): Promise<TokenAnswer> {
  const { id, secret } = client();
  const response = await providerFetch("google", TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ ...body, client_id: id, client_secret: secret }),
  });
  if (!response.ok) {
    // invalid_grant: the code or refresh token is no longer valid (revoked, expired, password changed).
    if ((await oauthErrorCode(response)) === "invalid_grant") throw new ProviderAccessError("google");
    throw new ProviderError("google", response.status);
  }
  return providerJson<TokenAnswer>("google", response);
}

function tokenSet(answer: TokenAnswer, refreshToken: string | null): TokenSet {
  return {
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token ?? refreshToken,
    expiresAt: answer.expires_in ? new Date(Date.now() + answer.expires_in * 1000) : null,
    scopes: (answer.scope ?? "").split(" ").filter(Boolean),
  };
}

/** Exchanges the code of the consent screen for tokens, and names the account. */
export async function googleExchange(
  code: string,
  codeVerifier: string,
  redirectUri: string,
): Promise<TokenSet & { accountId: string; accountName: string }> {
  const answer = await tokenRequest({
    grant_type: "authorization_code",
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
  });
  // Straight from Google's token endpoint over TLS: no signature check needed (OpenID Connect Core 3.1.3.7).
  const claims = answer.id_token ? decodeJwt(answer.id_token) : {};
  const subject = typeof claims.sub === "string" ? claims.sub : null;
  if (!subject) throw new ProviderError("google", null);
  const email = typeof claims.email === "string" ? claims.email : subject;
  return { ...tokenSet(answer, null), accountId: subject, accountName: email };
}

export async function googleRefresh(refreshToken: string): Promise<TokenSet> {
  return tokenSet(
    await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken }),
    refreshToken,
  );
}

/** Ends the Hub's access at Google. Best effort: the person can also remove it in their Google account. */
export async function googleRevoke(token: string): Promise<void> {
  const response = await providerFetch("google", REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  await response.body?.cancel();
}

/** Permissions the person did not grant. */
export function missingGooglePermissions(scopes: string[]): GooglePermission[] {
  return (Object.entries(GOOGLE_SCOPES) as [GooglePermission, string][])
    .filter(([, scope]) => !scopes.includes(scope))
    .map(([permission]) => permission);
}

const auth = (token: string) => ({ authorization: `Bearer ${token}`, accept: "application/json" });

type CalendarEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: { email?: string; self?: boolean; resource?: boolean; responseStatus?: string }[];
  htmlLink?: string;
  eventType?: string;
};

/**
 * A meeting with the addresses of the others invited (no rooms). They are
 * for meeting prep only: never stored, logged or sent to the browser.
 */
export type CalendarMeeting = Meeting & { guests: string[] };

/** Calendar entries that are not meetings. */
const NOT_MEETINGS = new Set(["workingLocation", "outOfOffice", "focusTime", "birthday"]);

const EVENT_FIELDS =
  "id,status,summary,start,end,location,hangoutLink,conferenceData/entryPoints,attendees(email,self,resource,responseStatus),htmlLink,eventType";

const httpsUrl = (value: string | undefined) => (value && /^https:\/\//i.test(value) ? value : null);

/** An event as a meeting; null for one that was cancelled or declined, or is not a meeting. */
function meetingOf(event: CalendarEvent): CalendarMeeting | null {
  if (event.status === "cancelled" || NOT_MEETINGS.has(event.eventType ?? "")) return null;
  const self = event.attendees?.find((attendee) => attendee.self);
  if (self?.responseStatus === "declined") return null;
  const start = event.start?.dateTime ?? event.start?.date;
  const end = event.end?.dateTime ?? event.end?.date;
  if (!start || !end) return null;
  const video = event.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === "video");
  const response = self?.responseStatus;
  return {
    id: event.id,
    title: event.summary?.trim() || null,
    start,
    end,
    allDay: !event.start?.dateTime,
    location: event.location?.trim() || null,
    joinUrl: httpsUrl(video?.uri) ?? httpsUrl(event.hangoutLink),
    url: httpsUrl(event.htmlLink),
    attendees: event.attendees?.length ?? 0,
    response:
      response === "accepted" || response === "tentative" || response === "needsAction" ? response : null,
    guests: (event.attendees ?? []).flatMap((attendee) =>
      !attendee.self && !attendee.resource && attendee.email ? [attendee.email.toLowerCase()] : [],
    ),
  };
}

/** Events of the person's main calendar between two instants, without declined ones. */
export async function googleMeetings(
  token: string,
  range: { start: Date; end: Date; timeZone: string },
): Promise<CalendarMeeting[]> {
  const url = new URL(`${CALENDAR_API}/calendars/primary/events`);
  url.search = new URLSearchParams({
    timeMin: range.start.toISOString(),
    timeMax: range.end.toISOString(),
    timeZone: range.timeZone,
    singleEvents: "true",
    orderBy: "startTime",
    // Enough for a busy week (Coming up reads 7 days).
    maxResults: "250",
    fields: `items(${EVENT_FIELDS})`,
  }).toString();
  const answer = await providerJson<{ items?: CalendarEvent[] }>(
    "google",
    await providerFetch("google", url.toString(), { headers: auth(token) }),
  );
  return (answer.items ?? []).flatMap((event) => meetingOf(event) ?? []);
}

/**
 * One event of the person's main calendar with its description, for meeting
 * prep; null when it is not a meeting of theirs (anymore).
 */
export async function googleMeeting(
  token: string,
  id: string,
): Promise<{ meeting: CalendarMeeting; description: string } | null> {
  const url = new URL(`${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(id)}`);
  url.search = new URLSearchParams({ fields: `${EVENT_FIELDS},description` }).toString();
  const response = await providerFetch("google", url.toString(), { headers: auth(token) });
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return null;
  }
  const event = await providerJson<CalendarEvent>("google", response);
  const meeting = meetingOf(event);
  return meeting ? { meeting, description: event.description ?? "" } : null;
}

/** A calendar event as Meetings reads it: who is invited and how it repeats. */
export type CalendarEntry = {
  id: string;
  /** The event's iCalendar UID: the same in every invited person's calendar. */
  uid: string | null;
  /** One event of a series. */
  recurring: boolean;
  /** For an event of a series: the start it has in the series, also when it was moved. */
  originalStart: string | null;
  title: string | null;
  start: string;
  end: string;
  allDay: boolean;
  /** Marked private or confidential. */
  private: boolean;
  /** The person's answer. */
  response: string | null;
  /** The people invited, without rooms and other resources. */
  attendees: { email: string; name: string | null; self: boolean }[];
  url: string | null;
};

type EntryEvent = Omit<CalendarEvent, "attendees"> & {
  iCalUID?: string;
  recurringEventId?: string;
  originalStartTime?: { dateTime?: string; date?: string };
  visibility?: string;
  attendees?: {
    email?: string;
    displayName?: string;
    self?: boolean;
    resource?: boolean;
    responseStatus?: string;
  }[];
};

const ENTRY_FIELDS =
  "id,status,summary,start,end,attendees(email,displayName,self,resource,responseStatus),htmlLink,eventType,iCalUID,recurringEventId,originalStartTime,visibility";

function entryOf(event: EntryEvent): CalendarEntry | null {
  if (event.status === "cancelled" || NOT_MEETINGS.has(event.eventType ?? "")) return null;
  const start = event.start?.dateTime ?? event.start?.date;
  const end = event.end?.dateTime ?? event.end?.date;
  if (!start || !end) return null;
  const attendees = (event.attendees ?? []).flatMap((attendee) =>
    attendee.email && !attendee.resource
      ? [
          {
            email: attendee.email.toLowerCase(),
            name: attendee.displayName?.trim() || null,
            self: attendee.self === true,
          },
        ]
      : [],
  );
  return {
    id: event.id,
    uid: event.iCalUID ?? null,
    recurring: Boolean(event.recurringEventId),
    originalStart: event.originalStartTime?.dateTime ?? event.originalStartTime?.date ?? null,
    title: event.summary?.trim() || null,
    start,
    end,
    allDay: !event.start?.dateTime,
    private: event.visibility === "private" || event.visibility === "confidential",
    response: event.attendees?.find((attendee) => attendee.self)?.responseStatus ?? null,
    attendees,
    url: httpsUrl(event.htmlLink),
  };
}

/** The events of the person's main calendar that overlap two instants (at most 250). */
export async function googleCalendarEntries(
  token: string,
  range: { start: Date; end: Date },
): Promise<CalendarEntry[]> {
  const url = new URL(`${CALENDAR_API}/calendars/primary/events`);
  url.search = new URLSearchParams({
    timeMin: range.start.toISOString(),
    timeMax: range.end.toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
    fields: `items(${ENTRY_FIELDS})`,
  }).toString();
  const answer = await providerJson<{ items?: EntryEvent[] }>(
    "google",
    await providerFetch("google", url.toString(), { headers: auth(token) }),
  );
  return (answer.items ?? []).flatMap((event) => entryOf(event) ?? []);
}

/** One event of the person's main calendar; null when it is not there (any more). */
export async function googleCalendarEntry(token: string, eventId: string): Promise<CalendarEntry | null> {
  const url = new URL(`${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}`);
  url.search = new URLSearchParams({ fields: ENTRY_FIELDS }).toString();
  const response = await providerFetch("google", url.toString(), { headers: auth(token) });
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return null;
  }
  return entryOf(await providerJson<EntryEvent>("google", response));
}

/**
 * The emails the overview looks at: unread, from the last day, in none of the
 * bulk categories. Newsletters and automatic messages that slip through are
 * recognised by their headers. "important" adds Gmail's own marker; "unread"
 * leaves the choice to the AI model.
 */
export const EMAIL_QUERIES = {
  important:
    "is:unread is:important newer_than:1d -category:promotions -category:social -category:updates -category:forums",
  unread: "is:unread newer_than:1d -category:promotions -category:social -category:updates -category:forums",
} as const;

/** How many emails each query asks Gmail for. */
const EMAIL_RESULTS: Record<keyof typeof EMAIL_QUERIES, number> = { important: 25, unread: 40 };

const HEADERS = ["From", "To", "Subject", "List-Id", "List-Unsubscribe", "Precedence", "Auto-Submitted"];

type GmailMessage = {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: { name: string; value: string }[] };
};

/** An email with what Gmail and its headers say about it, for the AI model to judge. */
export type EmailCandidate = {
  email: Email;
  /** Gmail marked it important. */
  gmailImportant: boolean;
  /** The person's address is in To, not only in Cc or Bcc. */
  toPerson: boolean;
  /** The sender's address has the person's domain. */
  sameDomain: boolean;
};

const domainOf = (address: string | null) => address?.split("@").pop()?.toLowerCase() ?? null;

/** Splits `"Ada Lovelace" <ada@example.org>` into name and address. */
export function parseAddress(value: string): { name: string | null; email: string | null } {
  const match = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(value);
  if (match) return { name: match[1]?.trim() || null, email: match[2]!.trim() };
  const email = value.trim();
  return { name: null, email: email.includes("@") ? email : null };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Gmail's previews contain HTML entities. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] === "#") {
      const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return ENTITIES[name.toLowerCase()] ?? entity;
  });
}

const AUTOMATED_SENDER = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster)@/i;

/** Mailing lists, newsletters and automatic messages. */
export function isBulk(headers: Map<string, string>, from: string | null): boolean {
  if (headers.has("list-id") || headers.has("list-unsubscribe")) return true;
  if (/^(bulk|list|junk)$/i.test(headers.get("precedence")?.trim() ?? "")) return true;
  const autoSubmitted = headers.get("auto-submitted")?.trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  return from !== null && AUTOMATED_SENDER.test(from);
}

/** The person's emails of one query, newest first (sender, subject and preview only). */
export async function googleEmails(
  token: string,
  account: string,
  which: keyof typeof EMAIL_QUERIES,
): Promise<EmailCandidate[]> {
  const list = new URL(`${GMAIL_API}/users/me/messages`);
  list.search = new URLSearchParams({
    q: EMAIL_QUERIES[which],
    maxResults: String(EMAIL_RESULTS[which]),
  }).toString();
  const ids = await providerJson<{ messages?: { id: string }[] }>(
    "google",
    await providerFetch("google", list.toString(), { headers: auth(token) }),
  );
  const messages = await Promise.all(
    (ids.messages ?? []).map(async ({ id }) => {
      const url = new URL(`${GMAIL_API}/users/me/messages/${encodeURIComponent(id)}`);
      url.searchParams.set("format", "metadata");
      for (const header of HEADERS) url.searchParams.append("metadataHeaders", header);
      url.searchParams.set("fields", "id,threadId,labelIds,snippet,internalDate,payload/headers");
      return providerJson<GmailMessage>(
        "google",
        await providerFetch("google", url.toString(), { headers: auth(token) }),
      );
    }),
  );
  const own = account.toLowerCase();
  const candidates: EmailCandidate[] = [];
  for (const message of messages) {
    const headers = new Map(
      (message.payload?.headers ?? []).map((header) => [header.name.toLowerCase(), header.value]),
    );
    const from = parseAddress(headers.get("from") ?? "");
    if (isBulk(headers, from.email)) continue;
    const received = Number(message.internalDate);
    candidates.push({
      email: {
        id: message.id,
        from,
        subject: headers.get("subject")?.trim() ?? "",
        preview: decodeEntities(message.snippet ?? ""),
        receivedAt: new Date(Number.isFinite(received) ? received : Date.now()).toISOString(),
        url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(message.threadId ?? message.id)}`,
        reason: null,
      },
      gmailImportant: message.labelIds?.includes("IMPORTANT") ?? false,
      toPerson: (headers.get("to") ?? "")
        .split(",")
        .some((part) => parseAddress(part).email?.toLowerCase() === own),
      sameDomain: from.email !== null && domainOf(from.email) === domainOf(own),
    });
  }
  return candidates.sort((a, b) => b.email.receivedAt.localeCompare(a.email.receivedAt));
}
