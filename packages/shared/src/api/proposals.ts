import { z } from "zod";
import { idSchema, nullableText } from "./common";
import {
  AFFECTED_TEAMS_MAX,
  type addendumSchema,
  entryDetailBaseSchema,
  idList,
  impactSchema,
  linksSchema,
  NOTE_MAX,
  optionalDate,
  optionalId,
  optionalText,
  PEOPLE_MAX,
  PERIOD_MAX,
  personalDataConfirmed,
  personRefSchema,
  RELATED_MAX,
  requiredText,
  reversibilitySchema,
  SUMMARY_MAX,
  TAGS_MAX,
  TEXT_MAX,
  TITLE_MAX,
} from "./logbook";

/*
 * Proposals and the consent process: draft → feedback → objection round →
 * decided, rejected or withdrawn (docs/logbook.md).
 */

export const QUESTION_MAX = 300;

export const PROPOSAL_STATUSES = [
  "draft",
  "feedback",
  "objection_round",
  "decided",
  "rejected",
  "withdrawn",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const REQUESTED_ROLES = ["consent_giver", "feedback_giver"] as const;
export type RequestedRole = (typeof REQUESTED_ROLES)[number];

export const RESPONSE_KINDS = ["question", "answer", "feedback", "go", "objection"] as const;
export type ResponseKind = (typeof RESPONSE_KINDS)[number];

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/**
 * Saving a draft needs only a title and a question; the rest is checked when
 * the proposal is submitted. Without a summary, the question is the summary.
 */
export const proposalDraftSchema = z.object({
  title: requiredText(TITLE_MAX),
  question: requiredText(QUESTION_MAX),
  summary: nullableText(SUMMARY_MAX)
    .optional()
    .transform((value) => value ?? null),
  body: optionalText(TEXT_MAX),
  proposalText: optionalText(TEXT_MAX),
  reversibility: reversibilitySchema,
  reversibilityReason: optionalText(NOTE_MAX),
  impact: z.preprocess(
    (value) => (value === "" || value === undefined ? null : value),
    impactSchema.nullable(),
  ),
  deciderId: optionalId,
  consentGiverIds: idList(PEOPLE_MAX),
  feedbackGiverIds: idList(PEOPLE_MAX),
  affectedTeamIds: idList(AFFECTED_TEAMS_MAX),
  teamId: optionalId,
  tagIds: idList(TAGS_MAX),
  feedbackDeadline: optionalDate,
  objectionPeriodDays: z.coerce.number().int().min(1).max(PERIOD_MAX),
  supersedesId: optionalId,
  reviewDate: optionalDate,
  links: linksSchema,
  relatedIds: idList(RELATED_MAX),
});
export type ProposalDraftInput = z.infer<typeof proposalDraftSchema>;

export const submitSchema = z.object({ personalDataConfirmed });

export const versionSchema = z.object({
  proposalText: requiredText(TEXT_MAX),
  changeNote: nullableText(NOTE_MAX)
    .optional()
    .transform((value) => value ?? null),
  personalDataConfirmed,
});
export type VersionInput = z.infer<typeof versionSchema>;

export const responseSchema = z.object({
  kind: z.enum(["question", "feedback", "objection"]),
  text: requiredText(TEXT_MAX),
  personalDataConfirmed,
});
export type ResponseInput = z.infer<typeof responseSchema>;

/** The version shown to the person: a Go or a decision counts only for what they read. */
const readVersion = z.coerce.number().int().min(1);

/** An optional public text needs the confirmation only when there is one. */
const confirmationIfText = z.boolean().optional();
const CONFIRM_TEXT = {
  path: ["personalDataConfirmed"],
  message: "Confirm that the text contains no personal data",
};
const confirmed = (text: string | null, confirmation: boolean | undefined) => !text || confirmation === true;

/** A comment on a Go is visible to everyone, so it needs the confirmation too. */
export const goSchema = z
  .object({
    text: nullableText(TEXT_MAX)
      .optional()
      .transform((value) => value ?? null),
    version: readVersion,
    personalDataConfirmed: confirmationIfText,
  })
  .refine((input) => confirmed(input.text, input.personalDataConfirmed), CONFIRM_TEXT);

export const answerSchema = z.object({
  questionId: idSchema,
  text: requiredText(TEXT_MAX),
  personalDataConfirmed,
});

/** Notes and reasons below are shown on the proposal or its history, so they need the confirmation too. */
export const resolveSchema = z
  .object({
    note: nullableText(NOTE_MAX)
      .optional()
      .transform((value) => value ?? null),
    personalDataConfirmed: confirmationIfText,
  })
  .refine((input) => confirmed(input.note, input.personalDataConfirmed), CONFIRM_TEXT);

export const extendSchema = z.object({
  phase: z.enum(["feedback", "objection"]),
  deadline: z.iso.date(),
});

export const changeReversibilitySchema = z.object({
  to: reversibilitySchema,
  reason: requiredText(NOTE_MAX),
  reversibilityReason: optionalText(NOTE_MAX),
  consentGiverIds: idList(PEOPLE_MAX),
  personalDataConfirmed,
});
export type ChangeReversibilityInput = z.infer<typeof changeReversibilitySchema>;

export const addParticipantSchema = z.object({
  personId: idSchema,
  role: z.enum(REQUESTED_ROLES),
});

export const removeParticipantSchema = z
  .object({
    personId: idSchema,
    role: z.enum(REQUESTED_ROLES),
    reason: nullableText(NOTE_MAX)
      .optional()
      .transform((value) => value ?? null),
    personalDataConfirmed: confirmationIfText,
  })
  .refine((input) => confirmed(input.reason, input.personalDataConfirmed), CONFIRM_TEXT);

export const replaceConsentGiverSchema = z.object({
  personId: idSchema,
  replacementId: idSchema,
  reason: requiredText(NOTE_MAX),
  personalDataConfirmed,
});

export const changeDeciderSchema = z
  .object({
    deciderId: idSchema,
    reason: nullableText(NOTE_MAX)
      .optional()
      .transform((value) => value ?? null),
    personalDataConfirmed: confirmationIfText,
  })
  .refine((input) => confirmed(input.reason, input.personalDataConfirmed), CONFIRM_TEXT);

export const publishSchema = z.object({
  summary: requiredText(SUMMARY_MAX),
  finalText: requiredText(TEXT_MAX),
  rationale: requiredText(TEXT_MAX),
  objectionHandling: nullableText(TEXT_MAX)
    .optional()
    .transform((value) => value ?? null),
  effectiveDate: optionalDate,
  version: readVersion,
  personalDataConfirmed,
});
export type PublishInput = z.infer<typeof publishSchema>;

/** The rationale of a rejection and the reason of a withdrawal are public too. */
export const rejectSchema = z.object({
  rationale: requiredText(TEXT_MAX),
  version: readVersion,
  personalDataConfirmed,
});

export const withdrawSchema = z.object({
  reason: optionalText(NOTE_MAX),
  personalDataConfirmed,
});

// ---------------------------------------------------------------------------
// The proposal page
// ---------------------------------------------------------------------------

/** A rule's answer: `code` says why not (see rules.ts on the server). */
export const checkSchema = z.object({ ok: z.boolean(), code: z.string().nullable() });
export type CheckResult = z.infer<typeof checkSchema>;

export const PARTICIPANT_STATES = [
  "waiting",
  "feedback_given",
  "go",
  "go_older_version",
  "objection",
  "no_access",
] as const;
export type ParticipantState = (typeof PARTICIPANT_STATES)[number];

const responseItem = z.object({
  id: idSchema,
  kind: z.enum(RESPONSE_KINDS),
  person: personRefSchema,
  text: z.string(),
  versionNumber: z.number().int(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
  resolutionNote: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
});
export type ResponseItem = z.infer<typeof responseItem>;

export const CRITERIA = [
  "started",
  "deadline_or_answers",
  "deadline",
  "consent",
  "no_blocking_objection",
  "consent_access",
  "decider_access",
] as const;

/** What a draft still needs before it can be submitted, as field names. */
export const SUBMISSION_GAPS = [
  "body",
  "proposalText",
  "impact",
  "deciderId",
  "reversibilityReason",
  "consentGiverIds",
  "consentGiverAccess",
  "feedbackDeadline",
  "objectionPeriodDays",
  "supersedesId",
] as const;
export type SubmissionGap = (typeof SUBMISSION_GAPS)[number];

export const permissionsSchema = z.object({
  editDraft: z.boolean(),
  submit: z.boolean(),
  newVersion: z.boolean(),
  startObjectionRound: checkSchema,
  ask: z.boolean(),
  answer: z.boolean(),
  giveFeedback: z.boolean(),
  object: z.boolean(),
  go: z.boolean(),
  withdrawGo: z.boolean(),
  extendFeedbackDeadline: z.boolean(),
  extendObjectionDeadline: z.boolean(),
  changeReversibility: z.boolean(),
  manageParticipants: z.boolean(),
  removeConsentGiverInObjectionRound: z.boolean(),
  changeDecider: z.boolean(),
  adminOverride: z.boolean(),
  publish: z.boolean(),
  reject: z.boolean(),
  withdraw: z.boolean(),
});
export type ProposalPermissions = z.infer<typeof permissionsSchema>;

export const proposalViewSchema = z.object({
  status: z.enum(PROPOSAL_STATUSES),
  reversibility: reversibilitySchema,
  reversibilityReason: z.string().nullable(),
  question: z.string(),
  feedbackDeadline: z.string(),
  objectionPeriodDays: z.number().int(),
  objectionDeadline: z.string().nullable(),
  /** Deadlines end at 23:59 on their date in this time zone. */
  timeZone: z.string(),
  readySince: z.string().nullable(),
  currentVersion: z.number().int(),
  proposer: personRefSchema,
  decider: personRefSchema.extend({ hasAccess: z.boolean() }),
  versions: z.array(
    z.object({
      id: idSchema,
      number: z.number().int(),
      text: z.string(),
      changeNote: z.string().nullable(),
      createdAt: z.string(),
      author: personRefSchema,
    }),
  ),
  participants: z.array(
    z.object({
      person: personRefSchema,
      role: z.enum(REQUESTED_ROLES),
      hasAccess: z.boolean(),
      state: z.enum(PARTICIPANT_STATES),
      removal: checkSchema.extend({ reasonRequired: z.boolean() }),
      /** Who may replace this consent giver (admins). */
      replacements: z.array(idSchema),
    }),
  ),
  questions: z.array(responseItem.extend({ answer: responseItem.nullable() })),
  feedback: z.array(responseItem),
  objections: z.array(
    responseItem.extend({ open: z.boolean(), blocking: z.boolean(), mayResolve: z.boolean() }),
  ),
  gos: z.array(responseItem.extend({ current: z.boolean() })),
  permissions: permissionsSchema,
  deciderChange: checkSchema.extend({ reasonRequired: z.boolean() }),
  /** Who the signed-in person may add in each role or make the decider. */
  choices: z.object({
    feedbackGivers: z.array(idSchema),
    consentGivers: z.array(idSchema),
    deciders: z.array(idSchema),
    /** Consent givers when changing to one-way: anyone but the proposer. */
    consentGiversForOneWay: z.array(idSchema),
  }),
  readiness: z.object({
    ready: z.boolean(),
    criteria: z.array(
      z.object({
        key: z.enum(CRITERIA),
        ok: z.boolean(),
        /** For counted criteria: how many of how many. */
        done: z.number().int().nullable(),
        total: z.number().int().nullable(),
      }),
    ),
  }),
  objectionHandlingRequired: z.boolean(),
  submissionGaps: z.array(z.enum(SUBMISSION_GAPS)),
  viewerIsConsentGiver: z.boolean(),
});
export type ProposalView = z.infer<typeof proposalViewSchema>;

export const entryDetailSchema = entryDetailBaseSchema.extend({ proposal: proposalViewSchema.nullable() });
export type EntryDetail = z.infer<typeof entryDetailSchema>;
export type Addendum = z.infer<typeof addendumSchema>;

/** The saved values of a draft, for its edit form. */
export const draftValuesSchema = z.object({
  title: z.string(),
  question: z.string(),
  summary: z.string().nullable(),
  body: z.string(),
  proposalText: z.string(),
  impact: impactSchema.nullable(),
  reversibility: reversibilitySchema,
  reversibilityReason: z.string(),
  deciderId: idSchema,
  consentGiverIds: z.array(idSchema),
  feedbackGiverIds: z.array(idSchema),
  affectedTeamIds: z.array(idSchema),
  teamId: idSchema.nullable(),
  tagIds: z.array(idSchema),
  feedbackDeadline: z.string(),
  objectionPeriodDays: z.number().int(),
  supersedes: z.object({ id: idSchema, number: z.number().int(), title: z.string() }).nullable(),
  reviewDate: z.string().nullable(),
  links: z.array(z.string()),
  related: z.array(z.object({ id: idSchema, number: z.number().int(), title: z.string() })),
});
export type DraftValues = z.infer<typeof draftValuesSchema>;

/** Default and earliest deadlines for a proposal submitted today. */
export const proposalDefaultsSchema = z.object({
  two_way: z.object({
    feedbackDeadline: z.string(),
    minimumFeedbackDeadline: z.string(),
    objectionPeriodDays: z.number().int(),
    minimumObjectionPeriodDays: z.number().int(),
  }),
  one_way: z.object({
    feedbackDeadline: z.string(),
    minimumFeedbackDeadline: z.string(),
    objectionPeriodDays: z.number().int(),
    minimumObjectionPeriodDays: z.number().int(),
  }),
  timeZone: z.string(),
});
export type ProposalDefaults = z.infer<typeof proposalDefaultsSchema>;

// ---------------------------------------------------------------------------
// My tasks
// ---------------------------------------------------------------------------

export const TASK_KINDS = [
  "draft",
  "feedback",
  "go",
  "answer",
  "decide",
  "questions",
  "objections",
  "start",
  "review",
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const taskListSchema = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      kind: z.enum(TASK_KINDS),
      number: z.number().int(),
      title: z.string(),
      /** How many (open questions or objections); the version a Go is needed on. */
      count: z.number().int().nullable(),
      due: z.string().nullable(),
    }),
  ),
});
export type TaskList = z.infer<typeof taskListSchema>;
export type Task = TaskList["items"][number];
