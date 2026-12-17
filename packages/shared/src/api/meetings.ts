import { z } from "zod";
import { idList, idSchema, requiredText } from "./common";
import { sourceStateSchema } from "./overview";

/*
 * Meetings (docs/meetings.md): one shared meeting log per meeting, with
 * notes and decisions. After a meeting in a person's calendar, the
 * overview asks what came out of it. Every member reads every log; the
 * meeting's people from the Hub (and whoever started the log) write in it.
 * A decision can go to the Logbook.
 */

export const TITLE_MAX = 200;
export const NOTES_MAX = 50_000;
/** About three hours of talk; the API takes at most 512 KiB a request. */
export const TRANSCRIPT_MAX = 200_000;
export const DECISION_MAX = 1_000;
export const ATTENDEES_MAX = 100;
export const DOMAINS_MAX = 20;
export const RETENTION_MONTHS_MAX = 120;

/** A person of the Hub. */
export const personRefSchema = z.object({ id: idSchema, name: z.string() });
export type PersonRef = z.infer<typeof personRefSchema>;

// ---------------------------------------------------------------------------
// Meetings from the person's calendar
// ---------------------------------------------------------------------------

/** A meeting of the person's calendar that waits for its log. */
export const openMeetingSchema = z.object({
  /** The event and its series in this person's calendar. */
  eventId: z.string(),
  seriesId: z.string().nullable(),
  title: z.string().nullable(),
  start: z.string(),
  end: z.string(),
  /** How many people besides the person. */
  others: z.number().int(),
  /** Its log, when someone started one and nothing is written in it yet. */
  logId: idSchema.nullable(),
  /** An AI app's draft waits in that log. */
  draft: z.boolean(),
});
export type OpenMeeting = z.infer<typeof openMeetingSchema>;

/** Meetings waiting for a log. The retired fields stay empty for older clients. */
export const meetingsOverviewSchema = z.object({
  state: sourceStateSchema,
  toLog: z.array(openMeetingSchema),
  today: z.tuple([]),
});
export type MeetingsOverview = z.infer<typeof meetingsOverviewSchema>;

/** A recent series and the event used to change its reminders. */
export const meetingSeriesSchema = z.object({
  id: z.string(),
  eventId: z.string(),
  title: z.string().nullable(),
  enabled: z.boolean(),
});
export type MeetingSeries = z.infer<typeof meetingSeriesSchema>;

/** Unlogged dates and all eligible series from the last two weeks. */
export const unloggedListSchema = z.object({
  state: sourceStateSchema,
  items: z.array(openMeetingSchema),
  series: z.array(meetingSeriesSchema),
});
export type UnloggedList = z.infer<typeof unloggedListSchema>;

/** A meeting in the caller's calendar. */
export const calendarMeetingSchema = z.object({ eventId: z.string().trim().min(1).max(1024) });
export type CalendarMeeting = z.infer<typeof calendarMeetingSchema>;

export const seriesReminderSchema = calendarMeetingSchema.extend({ enabled: z.boolean() });
export type SeriesReminder = z.infer<typeof seriesReminderSchema>;

// ---------------------------------------------------------------------------
// Meeting logs
// ---------------------------------------------------------------------------

export const logSummarySchema = z.object({
  id: idSchema,
  title: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  attendees: z.number().int(),
  decisions: z.number().int(),
  tasks: z.literal(0),
  writtenBy: personRefSchema.nullable(),
});
export type LogSummary = z.infer<typeof logSummarySchema>;

export const LOGS_PER_PAGE = 30;
export const logListQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(1000).optional() });
export type LogListQuery = z.infer<typeof logListQuerySchema>;
export const logListSchema = z.object({ items: z.array(logSummarySchema), more: z.boolean() });
export type LogList = z.infer<typeof logListSchema>;

export const attendeeSchema = z.object({
  name: z.string(),
  email: z.string(),
  /** A person of the Hub. */
  personId: idSchema.nullable(),
  /** From the organization (its email domains, or a person of the Hub). */
  internal: z.boolean(),
});
export type Attendee = z.infer<typeof attendeeSchema>;

export const meetingDecisionSchema = z.object({ id: idSchema, text: z.string() });
export type MeetingDecision = z.infer<typeof meetingDecisionSchema>;

export const meetingDraftSchema = z.object({
  id: idSchema,
  /** The AI app that wrote it. */
  app: z.string(),
  /** The person whose app it is. */
  author: personRefSchema.nullable(),
  text: z.string(),
  createdAt: z.string(),
});
export type MeetingDraft = z.infer<typeof meetingDraftSchema>;

export const LOG_ACTIONS = [
  "log.created",
  "log.changed",
  "transcript.changed",
  "decision.added",
  "decision.removed",
  "draft.added",
  "draft.used",
  "draft.dismissed",
] as const;
export type LogAction = (typeof LOG_ACTIONS)[number];

/** History shows the previous version of these texts. The log already has the latest one. */
export const LONG_LOG_ACTIONS: LogAction[] = ["log.changed", "draft.used", "transcript.changed"];

/** A change of a log. `before` and `after` keep the texts (notes, the transcript, a decision). */
export const logEventSchema = z.object({
  at: z.string(),
  actor: personRefSchema.nullable(),
  app: z.string().nullable(),
  action: z.enum(LOG_ACTIONS),
  before: z.string().nullable(),
  after: z.string().nullable(),
});
export type LogEvent = z.infer<typeof logEventSchema>;

/** Older clients receive history inline. The log page requests it when opened. */
export const logDetailQuerySchema = z.object({ history: z.literal("omit").optional() });
export type LogDetailQuery = z.infer<typeof logDetailQuerySchema>;
export const logHistorySchema = z.array(logEventSchema);
export type LogHistory = z.infer<typeof logHistorySchema>;

export const meetingLogSchema = z.object({
  id: idSchema,
  title: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  notes: z.string(),
  /** The meeting's transcript, plain text, as pasted; empty when there is none. */
  transcript: z.string(),
  /** Send it back with a change of the transcript (null: there was none yet). */
  transcriptUpdatedAt: z.string().nullable(),
  fromCalendar: z.boolean(),
  attendees: z.array(attendeeSchema),
  decisions: z.array(meetingDecisionSchema),
  tasks: z.tuple([]),
  /** AI apps' drafts, for the people who write in the log. */
  drafts: z.array(meetingDraftSchema),
  writtenBy: personRefSchema.nullable(),
  createdAt: z.string(),
  /** Send it back with a change of the title or notes: a change made meanwhile is refused instead of overwritten. */
  updatedAt: z.string(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  /** An AI model is set up and the person writes in the log. */
  canSuggest: z.boolean(),
  /** The last log of the same series. */
  previous: z
    .object({ id: idSchema, title: z.string(), startsAt: z.string(), tasks: z.tuple([]) })
    .nullable(),
  history: logHistorySchema,
});
export type MeetingLog = z.infer<typeof meetingLogSchema>;

export const logRefSchema = z.object({ id: idSchema });
export type LogRef = z.infer<typeof logRefSchema>;

/** A log written by hand: a phone call, a chat in the hallway. */
export const manualLogSchema = z
  .object({
    title: requiredText(TITLE_MAX),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    /** People of the Hub who were there besides the person. */
    attendeeIds: idList(ATTENDEES_MAX),
  })
  .refine((log) => Date.parse(log.endsAt) > Date.parse(log.startsAt), {
    path: ["endsAt"],
    error: "The end must be after the start",
  })
  .refine((log) => Date.parse(log.endsAt) - Date.parse(log.startsAt) <= 24 * 3600_000, {
    path: ["endsAt"],
    error: "A meeting lasts at most a day",
  });
export type ManualLog = z.infer<typeof manualLogSchema>;

export const logChangeSchema = z.object({
  title: requiredText(TITLE_MAX),
  notes: z.string().max(NOTES_MAX),
  /** The `updatedAt` the change is based on. */
  updatedAt: z.string(),
});
export type LogChange = z.infer<typeof logChangeSchema>;

/** The transcript, plain text. Empty removes it. */
export const transcriptChangeSchema = z.object({
  transcript: z.string().trim().max(TRANSCRIPT_MAX),
  /** The `transcriptUpdatedAt` the change is based on. */
  updatedAt: z.string().nullable(),
});
export type TranscriptChange = z.infer<typeof transcriptChangeSchema>;

export const decisionInputSchema = z.object({ text: requiredText(DECISION_MAX) });
export type DecisionInput = z.infer<typeof decisionInputSchema>;

/** What the AI model found in the notes. Nothing is added until a person confirms each. */
export const suggestionsSchema = z.object({
  decisions: z.array(z.string()),
  tasks: z.tuple([]),
});
export type Suggestions = z.infer<typeof suggestionsSchema>;

// ---------------------------------------------------------------------------
// Settings (admins)
// ---------------------------------------------------------------------------

const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    "Enter a domain, e.g. example.org",
  );

export const meetingSettingsInputSchema = z.object({
  /** The organization's email domains: their people count as internal. */
  internalDomains: z
    .array(domainSchema)
    .max(DOMAINS_MAX)
    .transform((domains) => [...new Set(domains)]),
  /** Logs older than this many months are deleted; null keeps them. */
  retentionMonths: z.number().int().min(1).max(RETENTION_MONTHS_MAX).nullable(),
});
export type MeetingSettingsInput = z.infer<typeof meetingSettingsInputSchema>;

export const meetingSettingsSchema = z.object({
  internalDomains: z.array(z.string()),
  retentionMonths: z.number().int().nullable(),
  /** The domains of the Hub's people, used while no domain is set. */
  peopleDomains: z.array(z.string()),
});
export type MeetingSettings = z.infer<typeof meetingSettingsSchema>;
