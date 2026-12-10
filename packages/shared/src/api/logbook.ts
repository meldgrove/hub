import { z } from "zod";
import { idSchema } from "./common";
import { timeZoneSchema } from "../locale";

/*
 * The Logbook: updates, decisions and learnings, and proposals that become
 * decisions through the consent process (proposals.ts). docs/logbook.md
 * describes the process.
 */

export const TITLE_MAX = 120;
export const SUMMARY_MAX = 280;
export const TEXT_MAX = 20_000;
export const NOTE_MAX = 1_000;
export const LINKS_MAX = 10;
export const RELATED_MAX = 10;
export const TAGS_MAX = 10;
export const PEOPLE_MAX = 50;
export const AFFECTED_TEAMS_MAX = 50;
export const TAG_NAME_MAX = 40;

/** Large entries stay at the top of the timeline (and on the overview) this long. */
export const MUST_READ_DAYS = 14;

export const ENTRY_TYPES = ["update", "decision", "learning"] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

/** Who needs to know: only the own team, other teams, or everyone ("Must read"). */
export const IMPACTS = ["small", "medium", "large"] as const;
export type Impact = (typeof IMPACTS)[number];

/** Two-way: easy to reverse. One-way: not reversible, or only at high cost. */
export const REVERSIBILITIES = ["two_way", "one_way"] as const;
export type Reversibility = (typeof REVERSIBILITIES)[number];

export const HOW_DECIDED = ["integrative_process", "role_decision", "management_decision", "other"] as const;
export type HowDecided = (typeof HOW_DECIDED)[number];

/** `published`: a logged entry. The others are the phases and outcomes of a proposal. */
export const ENTRY_STATUSES = [
  "draft",
  "feedback",
  "objection_round",
  "decided",
  "rejected",
  "withdrawn",
  "published",
] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/** The timeline's status filter. "Decided" covers decided proposals and logged decisions. */
export const STATUS_FILTERS = ["open", "decided", "rejected", "withdrawn"] as const;

/** Entries are shown as LB-<number>, e.g. LB-12. */
export function formatEntryRef(number: number): string {
  return `LB-${number}`;
}

/** Parses "LB-12", "lb12" or "12"; undefined for anything else. */
export function parseEntryRef(value: string): number | undefined {
  const match = /^\s*(?:lb-?)?(\d{1,9})\s*$/i.exec(value);
  if (!match?.[1]) return undefined;
  const number = Number(match[1]);
  return number > 0 ? number : undefined;
}

// ---------------------------------------------------------------------------
// Input building blocks. Form values are strings and lists; blanks become
// empty texts or null.
// ---------------------------------------------------------------------------

export const requiredText = (max: number) => z.string().trim().min(1).max(max);

/** Optional text that is stored as "" when left empty. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value ?? "");

const blankToNull = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.trim() === "") ? null : value;

export const optionalDate = z.preprocess(blankToNull, z.iso.date().nullable());
export const optionalId = z.preprocess(blankToNull, idSchema.nullable());

export const idList = (max: number) =>
  z
    .array(idSchema)
    .max(max)
    .optional()
    .transform((values) => [...new Set(values ?? [])]);

export const linksSchema = z
  .array(z.string())
  .optional()
  .transform((values) => [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))])
  .pipe(
    z
      .array(z.url({ protocol: /^https?$/, error: "Enter full addresses, e.g. https://example.org" }))
      .max(LINKS_MAX),
  );

/** The required "no personal data" checkbox; the server checks it again. */
export const personalDataConfirmed = z.literal(true, {
  error: "Confirm that the text contains no personal data",
});

export const impactSchema = z.enum(IMPACTS);
export const reversibilitySchema = z.enum(REVERSIBILITIES);

// ---------------------------------------------------------------------------
// Writing entries
// ---------------------------------------------------------------------------

const entryFields = {
  title: requiredText(TITLE_MAX),
  summary: requiredText(SUMMARY_MAX),
  body: optionalText(TEXT_MAX),
  impact: impactSchema,
  /** One of the author's teams (admins: any active team); null only for people in no team. */
  teamId: optionalId,
  affectedTeamIds: idList(AFFECTED_TEAMS_MAX),
  tagIds: idList(TAGS_MAX),
  links: linksSchema,
  relatedIds: idList(RELATED_MAX),
  personalDataConfirmed,
};

/** An update or a learning: published right away, editable by its author. */
export const noteInputSchema = z.object({
  type: z.enum(["update", "learning"]),
  ...entryFields,
  rationale: optionalText(TEXT_MAX),
});
export type NoteInput = z.infer<typeof noteInputSchema>;

const decisionObject = z.object({
  type: z.literal("decision"),
  ...entryFields,
  rationale: requiredText(TEXT_MAX),
  decisionText: requiredText(TEXT_MAX),
  reversibility: reversibilitySchema,
  reversibilityReason: optionalText(NOTE_MAX),
  howDecided: z.enum(HOW_DECIDED),
  deciderId: idSchema,
  involvedIds: idList(PEOPLE_MAX),
  decidedOn: z.iso.date(),
  effectiveDate: optionalDate,
  reviewDate: optionalDate,
  supersedesId: optionalId,
});

/** A decision made elsewhere, logged directly. Never edited; corrections are addenda. */
export const decisionInputSchema = decisionObject.refine(
  (input) => input.reversibility !== "one_way" || input.reversibilityReason.trim() !== "",
  {
    path: ["reversibilityReason"],
    message: "Explain why the decision is hard to reverse",
    when: (payload) =>
      (payload.value as { reversibility?: unknown } | undefined)?.reversibility === "one_way",
  },
);
export type DecisionInput = z.infer<typeof decisionInputSchema>;

/** "Log something": the fields depend on the type. */
export const logInputSchema = z.discriminatedUnion("type", [noteInputSchema, decisionInputSchema]);
export type LogInput = z.infer<typeof logInputSchema>;

/** Impact classifies an entry, so it may change after publication. */
export const impactInputSchema = z.object({ impact: impactSchema });

export const addendumInputSchema = z.object({
  text: requiredText(TEXT_MAX),
  personalDataConfirmed,
});
export type AddendumInput = z.infer<typeof addendumInputSchema>;

/** A created entry. */
export const entryRefSchema = z.object({ id: idSchema, number: z.number().int() });
export type EntryRef = z.infer<typeof entryRefSchema>;

// ---------------------------------------------------------------------------
// Reading entries
// ---------------------------------------------------------------------------

export const personRefSchema = z.object({ id: idSchema, name: z.string() });
export type PersonRef = z.infer<typeof personRefSchema>;
const named = z.object({ id: idSchema, name: z.string() });
const linkedEntry = z.object({ number: z.number().int(), title: z.string() });

export const timelineQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  type: z.enum(ENTRY_TYPES).optional(),
  status: z.enum(STATUS_FILTERS).optional(),
  impact: impactSchema.optional(),
  reversibility: reversibilitySchema.optional(),
  how: z.enum(HOW_DECIDED).optional(),
  team: idSchema.optional(),
  affected: idSchema.optional(),
  tag: idSchema.optional(),
  person: idSchema.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export type TimelineQuery = z.infer<typeof timelineQuerySchema>;

export const TIMELINE_PAGE_SIZE = 25;

export const timelineItemSchema = z.object({
  id: idSchema,
  number: z.number().int(),
  type: z.enum(ENTRY_TYPES),
  status: z.enum(ENTRY_STATUSES),
  title: z.string(),
  summary: z.string(),
  impact: impactSchema.nullable(),
  /** Large and published in the last MUST_READ_DAYS days, still in force. */
  pinned: z.boolean(),
  publishedAt: z.string().nullable(),
  editedAt: z.string().nullable(),
  superseded: z.boolean(),
  team: z.string().nullable(),
  author: z.string(),
  isProposal: z.boolean(),
  decidedOn: z.string().nullable(),
  decider: z.string().nullable(),
  reversibility: reversibilitySchema.nullable(),
  feedbackDeadline: z.string().nullable(),
  objectionDeadline: z.string().nullable(),
  tags: z.array(z.string()),
  affectedTeams: z.array(z.string()),
});
export type TimelineItem = z.infer<typeof timelineItemSchema>;
export const timelineSchema = z.object({
  items: z.array(timelineItemSchema),
  page: z.number().int(),
  hasMore: z.boolean(),
});
export type Timeline = z.infer<typeof timelineSchema>;

/** Large decisions of the last MUST_READ_DAYS days, newest first: the overview card. */
export const importantDecisionsSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      number: z.number().int(),
      title: z.string(),
      summary: z.string(),
      team: z.string().nullable(),
      /** When it was decided (a proposal) or logged. */
      at: z.string(),
    }),
  ),
});
export type ImportantDecisions = z.infer<typeof importantDecisionsSchema>;

/** Choices for the forms and the timeline's filters. */
export const logbookOptionsSchema = z.object({
  /** Every team; inactive ones only for the filters. */
  teams: z.array(named.extend({ active: z.boolean() })),
  /** Every tag; inactive ones only for the filters. */
  tags: z.array(named.extend({ active: z.boolean() })),
  /** Everyone with access, for the people fields. */
  people: z.array(personRefSchema),
  /** Teams the signed-in person may name as the owning team. */
  ownerTeamIds: z.array(idSchema),
  /** Today in the process time zone, for date fields. */
  today: z.string(),
});
export type LogbookOptions = z.infer<typeof logbookOptionsSchema>;

/** Entries for the related-entries and supersedes pickers. */
export const pickerQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  supersedable: z.enum(["true", "false"]).optional(),
  exclude: idSchema.optional(),
});
export const pickerSchema = z.object({
  items: z.array(
    z.object({ id: idSchema, number: z.number().int(), title: z.string(), type: z.enum(ENTRY_TYPES) }),
  ),
});
export type PickerEntry = z.infer<typeof pickerSchema>["items"][number];

export const addendumSchema = z.object({
  id: idSchema,
  text: z.string(),
  createdAt: z.string(),
  author: personRefSchema,
});

/** An entry with everything its page shows. `proposal` is set for proposals (proposals.ts). */
export const entryDetailBaseSchema = z.object({
  id: idSchema,
  number: z.number().int(),
  type: z.enum(ENTRY_TYPES),
  status: z.enum(ENTRY_STATUSES),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  rationale: z.string(),
  impact: impactSchema.nullable(),
  pinned: z.boolean(),
  team: named.nullable(),
  author: personRefSchema,
  links: z.array(z.string()),
  tags: z.array(named),
  affectedTeams: z.array(named),
  related: z.array(z.object({ id: idSchema, number: z.number().int(), title: z.string() })),
  supersedes: linkedEntry.extend({ id: idSchema }).nullable(),
  supersededBy: linkedEntry.nullable(),
  createdAt: z.string(),
  submittedAt: z.string().nullable(),
  publishedAt: z.string().nullable(),
  editedAt: z.string().nullable(),
  isProposal: z.boolean(),
  decision: z
    .object({
      reversibility: reversibilitySchema.nullable(),
      reversibilityReason: z.string().nullable(),
      decider: personRefSchema,
      howDecided: z.enum(HOW_DECIDED),
      effectiveDate: z.string().nullable(),
      reviewDate: z.string().nullable(),
    })
    .nullable(),
  outcome: z
    .object({
      result: z.enum(["adopted", "rejected", "withdrawn", "recorded"]),
      finalText: z.string(),
      objectionHandling: z.string().nullable(),
      decidedBy: personRefSchema,
      decidedOn: z.string(),
    })
    .nullable(),
  involved: z.array(personRefSchema),
  addenda: z.array(addendumSchema),
  /** What the signed-in person may do. */
  may: z.object({ edit: z.boolean(), addAddendum: z.boolean(), changeImpact: z.boolean() }),
});
export type EntryDetailBase = z.infer<typeof entryDetailBaseSchema>;

/** The saved values of an update or learning, for its edit form. */
export const noteValuesSchema = z.object({
  type: z.enum(["update", "learning"]),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  rationale: z.string(),
  impact: impactSchema.nullable(),
  teamId: idSchema.nullable(),
  affectedTeamIds: z.array(idSchema),
  tagIds: z.array(idSchema),
  links: z.array(z.string()),
  related: z.array(z.object({ id: idSchema, number: z.number().int(), title: z.string() })),
});
export type NoteValues = z.infer<typeof noteValuesSchema>;

/** Revisions of an update or learning, proposal versions, and every recorded event, oldest first. */
export const entryHistorySchema = z.object({
  revisions: z.array(
    z.object({
      revision: z.number().int(),
      type: z.enum(ENTRY_TYPES),
      title: z.string(),
      summary: z.string(),
      body: z.string(),
      rationale: z.string(),
      impact: impactSchema.nullable(),
      team: z.string().nullable(),
      tags: z.array(z.string()),
      affectedTeams: z.array(z.string()),
      links: z.array(z.string()),
      related: z.array(z.string()),
      editor: z.string(),
      createdAt: z.string(),
    }),
  ),
  versions: z.array(
    z.object({
      number: z.number().int(),
      text: z.string(),
      changeNote: z.string().nullable(),
      author: z.string(),
      createdAt: z.string(),
    }),
  ),
  events: z.array(
    z.object({
      id: idSchema,
      action: z.string(),
      /**
       * What the event recorded, ready to show: people by name, the old and
       * new value (impact, reversibility, deadline, decider), the role,
       * phase, version and reason. Fields an event doesn't have are null.
       */
      details: z.object({
        person: z.string().nullable(),
        role: z.string().nullable(),
        replacement: z.string().nullable(),
        phase: z.string().nullable(),
        from: z.string().nullable(),
        to: z.string().nullable(),
        version: z.number().int().nullable(),
        reason: z.string().nullable(),
      }),
      actor: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});
export type EntryHistory = z.infer<typeof entryHistorySchema>;
export type EventDetails = EntryHistory["events"][number]["details"];

// ---------------------------------------------------------------------------
// Admin: tags and process settings
// ---------------------------------------------------------------------------

export const tagInputSchema = z.object({ name: requiredText(TAG_NAME_MAX) });
export const tagUpdateSchema = z.object({
  name: requiredText(TAG_NAME_MAX).optional(),
  active: z.boolean().optional(),
});
export const tagListSchema = z.object({
  items: z.array(named.extend({ active: z.boolean(), entries: z.number().int() })),
});
export type TagList = z.infer<typeof tagListSchema>;

export type Periods = { feedback: number; objection: number };

/** Minimum periods in working days. Nobody can go below them. */
export const MINIMUM_PERIODS: Record<Reversibility, Periods> = {
  two_way: { feedback: 1, objection: 1 },
  one_way: { feedback: 5, objection: 3 },
};

/** Default periods in working days, until an admin changes them. */
export const DEFAULT_PERIODS: Record<Reversibility, Periods> = {
  two_way: { feedback: 2, objection: 1 },
  one_way: { feedback: 5, objection: 3 },
};

export const PERIOD_MAX = 60;

const periodsSchema = z.object({ feedback: z.number().int(), objection: z.number().int() });

/** Admin setting: default periods and the time zone in which deadlines end. */
export const processSettingsSchema = z
  .object({
    periods: z.object({ two_way: periodsSchema, one_way: periodsSchema }),
    timeZone: timeZoneSchema,
  })
  .superRefine((value, ctx) => {
    for (const type of REVERSIBILITIES) {
      for (const phase of ["feedback", "objection"] as const) {
        const minimum = MINIMUM_PERIODS[type][phase];
        const days = value.periods[type][phase];
        if (days < minimum || days > PERIOD_MAX) {
          ctx.addIssue({
            code: "custom",
            path: ["periods", type, phase],
            message: `Between ${minimum} and ${PERIOD_MAX} working days`,
          });
        }
      }
    }
  });
export type ProcessSettings = z.infer<typeof processSettingsSchema>;
