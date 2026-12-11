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
  /** Everyone invited, including the person. */
  attendees: z.number().int(),
  /** The person's answer; null when they organise it alone or are not listed. */
  response: z.enum(["accepted", "tentative", "needsAction"]).nullable(),
});
export type Meeting = z.infer<typeof meetingSchema>;

export const meetingListSchema = z.object({
  state: sourceStateSchema,
  items: z.array(meetingSchema),
});
export type MeetingList = z.infer<typeof meetingListSchema>;

export const emailSchema = z.object({
  id: z.string(),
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
