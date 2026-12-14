import { z } from "zod";

/**
 * Whether a part of the overview could be read:
 * - ok: the items are the person's
 * - unavailable: the installation has not set up the provider
 * - not_connected: the person has not connected the account
 * - reconnect: the provider ended the access; the person connects again
 * - missing_permission: the person did not grant this permission (Google)
 */
export const sourceStateSchema = z.enum([
  "ok",
  "unavailable",
  "not_connected",
  "reconnect",
  "missing_permission",
]);
export type SourceState = z.infer<typeof sourceStateSchema>;

export const meetingSchema = z.object({
  id: z.string(),
  /** Null for events whose details the person may not see. */
  title: z.string().nullable(),
  start: z.string(),
  end: z.string(),
  /** All-day events have dates (YYYY-MM-DD) as start and end (exclusive). */
  allDay: z.boolean(),
  location: z.string().nullable(),
  /** The video call. */
  joinUrl: z.url().nullable(),
  /** The event in Google Calendar. */
  url: z.url().nullable(),
  /** The people invited, including the person; rooms are not counted. */
  attendees: z.number().int(),
  /** Someone besides the person is invited. */
  withOthers: z.boolean(),
  /** The person's answer; null when they organise it alone or are not listed. */
  response: z.enum(["accepted", "tentative", "needsAction"]).nullable(),
});
export type Meeting = z.infer<typeof meetingSchema>;

/** All-day events use local dates. The calendar already selects them for today. */
export function remainingMeetings(meetings: Meeting[], now: number): Meeting[] {
  return meetings.filter((meeting) => meeting.allDay || Date.parse(meeting.end) > now);
}

/** A link in a meeting's prep: a path in the Hub. */
const prepLink = z.object({ ref: z.string().nullable(), title: z.string(), url: z.string() });

/**
 * What the Hub has ready for a meeting with others ("Prepared for you"),
 * from the event's guests, title and description. Read when the person
 * looks; nothing of the event is stored. Nothing of it goes to the AI model.
 */
export const meetingPrepSchema = z.object({
  /** Hub people invited besides the person, with their active teams. */
  people: z.array(z.object({ id: z.string(), name: z.string(), teams: z.array(z.string()) })),
  /** Everyone else invited, summed up by the domain of their address. */
  guests: z.array(z.object({ domain: z.string(), count: z.number().int() })),
  /** Empty for clients predating the removal of action items. */
  tasks: z.tuple([]),
  /** Decisions of the Logbook that clearly belong to the meeting. */
  decisions: z.array(prepLink),
  /** Handbook pages that clearly belong to the meeting. */
  pages: z.array(prepLink),
});
export type MeetingPrep = z.infer<typeof meetingPrepSchema>;

export const meetingListSchema = z.object({
  state: sourceStateSchema,
  items: z.array(meetingSchema),
  /** Local date only when the whole day's schedule can be used to infer gaps. */
  completeDay: z.iso.date().optional(),
});
export type MeetingList = z.infer<typeof meetingListSchema>;

export const emailSchema = z.object({
  /** One message, used for the importance decision. */
  id: z.string(),
  /** The conversation, used for the row in the agenda. */
  threadId: z.string(),
  from: z.object({ name: z.string().nullable(), email: z.string().nullable() }),
  subject: z.string(),
  /** Gmail's short preview of the text. */
  preview: z.string(),
  receivedAt: z.string(),
  /** The email in Gmail. */
  url: z.url(),
  /** Why it matters, in a few words, when the AI model picked it. */
  reason: z.string().nullable(),
});
export type Email = z.infer<typeof emailSchema>;

/** Hide the conversation through the message the person saw. A newer reply can still appear. */
export const dismissEmailSchema = z.object({
  threadId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  receivedAt: z.iso.datetime(),
});
export type DismissEmail = z.infer<typeof dismissEmailSchema>;

/** A quick check of the unread inbox. Null when a full read is needed. */
export const inboxRevisionSchema = z.object({ revision: z.string().nullable() });
export type InboxRevision = z.infer<typeof inboxRevisionSchema>;

/**
 * Who picked the important emails: the installation's AI model (for people
 * who use the morning brief) or Gmail's own marker.
 */
export const emailPickerSchema = z.enum(["ai", "gmail"]);
export type EmailPickerKind = z.infer<typeof emailPickerSchema>;

export const emailListSchema = z.object({
  state: sourceStateSchema,
  items: z.array(emailSchema),
  pickedBy: emailPickerSchema,
  revision: z.string().optional(),
});
export type EmailList = z.infer<typeof emailListSchema>;

export const taskSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.url(),
  /** The status option, e.g. "In progress". */
  status: z.string().nullable(),
  /** A date (YYYY-MM-DD) or a date and time. */
  due: z.string().nullable(),
  /** The task database. */
  source: z.string(),
});
export type Task = z.infer<typeof taskSchema>;

export const taskListSchema = z.object({
  state: sourceStateSchema,
  items: z.array(taskSchema),
  /** How many task databases the Hub could read. */
  sources: z.number().int(),
});
export type TaskList = z.infer<typeof taskListSchema>;
