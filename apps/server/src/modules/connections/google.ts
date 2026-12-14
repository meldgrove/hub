import { decodeJwt } from "jose";
import type { Email } from "@hub/shared/api/overview";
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

type GoogleEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: {
    email?: string;
    displayName?: string;
    self?: boolean;
    resource?: boolean;
    responseStatus?: string;
  }[];
  htmlLink?: string;
  eventType?: string;
  iCalUID?: string;
  recurringEventId?: string;
  originalStartTime?: { dateTime?: string; date?: string };
  visibility?: string;
};

/** The person's answer to an invitation. */
export type CalendarResponse = "accepted" | "tentative" | "needsAction" | "declined";

/**
 * An event of the person's main calendar, as every part of the Hub reads it
 * (the day, Coming up, meeting prep, Meetings). The addresses of the people
 * invited are never stored (until someone logs the meeting), logged or sent
 * to the browser.
 */
export type CalendarEvent = {
  id: string;
  /** The event's iCalendar UID: the same in every invited person's calendar. */
  uid: string | null;
  /** The series in this person's calendar, or null for a one-off. */
  seriesId: string | null;
  /** For an event of a series: the start it has in the series, also when it was moved. */
  originalStart: string | null;
  /** Null for events whose details the person may not see. */
  title: string | null;
  start: string;
  end: string;
  /** All-day events have dates (YYYY-MM-DD) as start and end (exclusive). */
  allDay: boolean;
  location: string | null;
  /** The video call. */
  joinUrl: string | null;
  /** The event in Google Calendar. */
  url: string | null;
  /** Marked private or confidential. */
  private: boolean;
  /** The person's answer; null when they organise it alone or are not listed. */
  response: CalendarResponse | null;
  /** The people invited, the person too (`self`); rooms and other resources are left out. */
  attendees: { email: string; name: string | null; self: boolean }[];
  /** Someone besides the person is invited: a meeting with others. */
  withOthers: boolean;
};

/** Calendar entries that are not meetings. */
const NOT_MEETINGS = new Set(["workingLocation", "outOfOffice", "focusTime", "birthday"]);

const RESPONSES = new Set<string>(["accepted", "tentative", "needsAction", "declined"]);

const EVENT_FIELDS =
  "id,status,summary,start,end,location,hangoutLink,conferenceData/entryPoints,attendees(email,displayName,self,resource,responseStatus),htmlLink,eventType,iCalUID,recurringEventId,originalStartTime,visibility";

const httpsUrl = (value: string | undefined) => (value && /^https:\/\//i.test(value) ? value : null);

/** An event of the calendar; null for one that was cancelled or is not a meeting (out of office, …). */
function eventOf(event: GoogleEvent): CalendarEvent | null {
  if (event.status === "cancelled" || NOT_MEETINGS.has(event.eventType ?? "")) return null;
  const start = event.start?.dateTime ?? event.start?.date;
  const end = event.end?.dateTime ?? event.end?.date;
  if (!start || !end) return null;
  const video = event.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === "video");
  const response = event.attendees?.find((attendee) => attendee.self)?.responseStatus ?? "";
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
    seriesId: event.recurringEventId ?? null,
    originalStart: event.originalStartTime?.dateTime ?? event.originalStartTime?.date ?? null,
    title: event.summary?.trim() || null,
    start,
    end,
    allDay: !event.start?.dateTime,
    location: event.location?.trim() || null,
    joinUrl: httpsUrl(video?.uri) ?? httpsUrl(event.hangoutLink),
    url: httpsUrl(event.htmlLink),
    private: event.visibility === "private" || event.visibility === "confidential",
    response: RESPONSES.has(response) ? (response as CalendarResponse) : null,
    attendees,
    withOthers: attendees.some((attendee) => !attendee.self),
  };
}

/**
 * The events of the person's main calendar that overlap two instants (at
 * most 250), declined ones too. With `timeZone`, times come in that zone.
 */
export async function googleEvents(
  token: string,
  range: { start: Date; end: Date; timeZone?: string },
): Promise<{ items: CalendarEvent[]; complete: boolean }> {
  const url = new URL(`${CALENDAR_API}/calendars/primary/events`);
  url.search = new URLSearchParams({
    timeMin: range.start.toISOString(),
    timeMax: range.end.toISOString(),
    ...(range.timeZone ? { timeZone: range.timeZone } : {}),
    singleEvents: "true",
    orderBy: "startTime",
    // Enough for a busy week (Coming up reads 7 days).
    maxResults: "250",
    fields: `nextPageToken,items(${EVENT_FIELDS})`,
  }).toString();
  const answer = await providerJson<{ items?: GoogleEvent[]; nextPageToken?: string }>(
    "google",
    await providerFetch("google", url.toString(), { headers: auth(token) }),
  );
  // Focus time and absences aren't meetings, but neither are they free time.
  // Keep the normal meeting list even when we can't infer availability.
  let complete = !answer.nextPageToken && Array.isArray(answer.items);
  const items = (answer.items ?? []).flatMap((raw) => {
    const event = eventOf(raw);
    if (event) return [event];
    if (raw.status !== "cancelled" && raw.eventType !== "birthday" && raw.eventType !== "workingLocation") {
      complete = false;
    }
    return [];
  });
  return { items, complete };
}

/**
 * One event of the person's main calendar with its description (for meeting
 * prep only); null when it is not there (any more) or not a meeting.
 */
export async function googleEvent(
  token: string,
  id: string,
): Promise<{ event: CalendarEvent; description: string } | null> {
  const url = new URL(`${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(id)}`);
  url.search = new URLSearchParams({ fields: `${EVENT_FIELDS},description` }).toString();
  const response = await providerFetch("google", url.toString(), { headers: auth(token) });
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return null;
  }
  const raw = await providerJson<GoogleEvent>("google", response);
  const event = eventOf(raw);
  return event ? { event, description: raw.description ?? "" } : null;
}

/**
 * Unread inbox messages from the last day, in none of the
 * bulk categories. Newsletters and automatic messages that slip through are
 * recognised by their headers. "important" adds Gmail's own marker; "unread"
 * leaves the choice to the AI model.
 */
const unread =
  "in:inbox is:unread newer_than:1d -category:promotions -category:social -category:updates -category:forums";
export const EMAIL_QUERIES = { important: `${unread} is:important`, unread } as const;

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
  // Senders choose these headers. Parse them in linear time: a backtracking
  // regex took seconds on a header of a few thousand spaces and blocked the server.
  const text = value.trim();
  const open = text.lastIndexOf("<");
  if (open !== -1 && text.endsWith(">")) {
    const email = text.slice(open + 1, -1).trim();
    if (email && !email.includes(">")) {
      const name = text.slice(0, open).trim().replace(/^"|"$/g, "").trim();
      return { name: name || null, email };
    }
  }
  return { name: null, email: text.includes("@") ? text : null };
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

/** Only the IDs, so checking for changes takes one request even in a busy inbox. */
export async function googleMessageIds(token: string, which: keyof typeof EMAIL_QUERIES) {
  const list = new URL(`${GMAIL_API}/users/me/messages`);
  list.search = new URLSearchParams({
    q: EMAIL_QUERIES[which],
    maxResults: String(EMAIL_RESULTS[which]),
  }).toString();
  const ids = await providerJson<{ messages?: { id: string }[] }>(
    "google",
    await providerFetch("google", list.toString(), { headers: auth(token) }),
  );
  return (ids.messages ?? []).map(({ id }) => id);
}

/** The newest eligible message in each conversation, newest first. */
export async function googleEmails(token: string, account: string, ids: string[]): Promise<EmailCandidate[]> {
  const messages = await Promise.all(
    ids.map(async (id) => {
      const url = new URL(`${GMAIL_API}/users/me/messages/${encodeURIComponent(id)}`);
      url.searchParams.set("format", "metadata");
      for (const header of HEADERS) url.searchParams.append("metadataHeaders", header);
      url.searchParams.set("fields", "id,threadId,labelIds,snippet,internalDate,payload/headers");
      const response = await providerFetch("google", url.toString(), { headers: auth(token) });
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      return providerJson<GmailMessage>("google", response);
    }),
  );
  const own = account.toLowerCase();
  const conversations = new Map<string, EmailCandidate>();
  for (const message of messages) {
    // The person may have read, archived or deleted it since Gmail listed it.
    if (!message?.labelIds?.includes("INBOX") || !message.labelIds.includes("UNREAD")) continue;
    const threadId = message.threadId || message.id;
    const received = Number(message.internalDate);
    const receivedAt = new Date(Number.isFinite(received) ? received : Date.now()).toISOString();
    const previous = conversations.get(threadId);
    if (previous && previous.email.receivedAt >= receivedAt) continue;
    const headers = new Map(
      (message.payload?.headers ?? []).map((header) => [header.name.toLowerCase(), header.value]),
    );
    const from = parseAddress(headers.get("from") ?? "");
    if (isBulk(headers, from.email)) continue;
    conversations.set(threadId, {
      email: {
        id: message.id,
        threadId,
        from,
        subject: headers.get("subject")?.trim() ?? "",
        preview: decodeEntities(message.snippet ?? ""),
        receivedAt,
        url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(threadId)}`,
        reason: null,
      },
      gmailImportant: message.labelIds.includes("IMPORTANT"),
      toPerson: (headers.get("to") ?? "")
        .split(",")
        .some((part) => parseAddress(part).email?.toLowerCase() === own),
      sameDomain: from.email !== null && domainOf(from.email) === domainOf(own),
    });
  }
  return [...conversations.values()].sort((a, b) => b.email.receivedAt.localeCompare(a.email.receivedAt));
}
