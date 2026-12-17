import { z } from "zod";
import { agendaItemSchema } from "./agenda";
import { sourceStateSchema } from "./overview";
import { nullableText } from "./common";

/**
 * Model providers for the morning brief. `openai_compatible` covers every
 * other API that speaks OpenAI's chat completions (Azure OpenAI, vLLM, …).
 */
export const AI_PROVIDER_KINDS = ["mistral", "anthropic", "openai", "openai_compatible"] as const;
export const aiProviderKindSchema = z.enum(AI_PROVIDER_KINDS);
export type AiProviderKind = z.infer<typeof aiProviderKindSchema>;

export const AI_PROVIDER_LABELS: Record<AiProviderKind, string> = {
  mistral: "Mistral AI",
  anthropic: "Anthropic",
  openai: "OpenAI",
  openai_compatible: "OpenAI-compatible API",
};

/** Default API base URLs; `openai_compatible` has none and needs one. */
export const AI_DEFAULT_BASE_URLS: Record<AiProviderKind, string | null> = {
  mistral: "https://api.mistral.ai/v1",
  anthropic: null,
  openai: "https://api.openai.com/v1",
  openai_compatible: null,
};

/** The installation's model (Administration → AI model). The key is never returned. */
export const aiSettingsSchema = z.object({
  configured: z.boolean(),
  kind: aiProviderKindSchema.nullable(),
  baseUrl: z.string().nullable(),
  model: z.string().nullable(),
  /** The last four characters of the stored key, e.g. "…3f9a". */
  apiKeyHint: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

export const aiSettingsUpdateSchema = z
  .object({
    kind: aiProviderKindSchema,
    baseUrl: z
      .preprocess(
        (value) => (typeof value === "string" && value.trim() === "" ? null : value),
        z
          .url({ protocol: /^https?$/ })
          .max(500)
          .nullable(),
      )
      .optional(),
    model: z.string().trim().min(1).max(200),
    /** Write-only; leave out to keep the stored key. */
    apiKey: nullableText(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "openai_compatible" && !value.baseUrl) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "Enter the API's address" });
    }
  });
export type AiSettingsUpdate = z.infer<typeof aiSettingsUpdateSchema>;

/** ISO weekday: 1 is Monday, 7 is Sunday. */
export const weekdaySchema = z.number().int().min(1).max(7);

/** Only these agenda sources can contribute to the brief. */
export const BRIEF_SOURCES = ["calendar", "gmail", "notion", "logbook", "handbook"] as const;
const briefSourceSchema = z.enum(BRIEF_SOURCES);
export type BriefSource = z.infer<typeof briefSourceSchema>;
const selectedSources = z
  .array(briefSourceSchema)
  .max(BRIEF_SOURCES.length)
  .transform((sources) => BRIEF_SOURCES.filter((source) => sources.includes(source)));

/** When the person's brief is written: on these days, from this time on, in their time zone. */
export const briefPreferencesSchema = z.object({
  enabled: z.boolean(),
  /** Null preserves the original automatic schedule, which requires a connected account. */
  sources: selectedSources.nullable(),
  emailPreviews: z.boolean(),
  /** HH:MM, in quarter hours. */
  time: z.string().regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, "Pick a time in quarter hours"),
  days: z
    .array(weekdaySchema)
    .max(7)
    .transform((days) => [...new Set(days)].sort()),
});
export type BriefPreferences = z.infer<typeof briefPreferencesSchema>;

/** A schedule-only update from an older client leaves both choices untouched. */
export const briefPreferencesUpdateSchema = briefPreferencesSchema.extend({
  sources: selectedSources.optional(),
  emailPreviews: z.boolean().optional(),
});
export type BriefPreferencesUpdate = z.infer<typeof briefPreferencesUpdateSchema>;

export const DEFAULT_BRIEF_PREFERENCES: BriefPreferences = {
  enabled: true,
  sources: null,
  emailPreviews: true,
  time: "07:30",
  days: [1, 2, 3, 4, 5],
};

export const BRIEF_POINT_KINDS = ["meeting", "email", "task", "decision"] as const;

export const briefPointSchema = z.object({
  text: z.string(),
  /** What the point is about, with a link to it. */
  kind: z.enum(BRIEF_POINT_KINDS).nullable(),
  url: z.string().nullable(),
  /** Timed meetings expire even without a calendar link. Older briefs lack these times. */
  endsAt: z.iso.datetime({ offset: true }).optional(),
  /** Distinguish the original email from a later reply with the same conversation link. */
  receivedAt: z.iso.datetime().optional(),
  /** The agenda item a task is about: one page can have several steps, one after the other. */
  item: agendaItemSchema.pick({ source: true, id: true }).optional(),
});
export type BriefPoint = z.infer<typeof briefPointSchema>;

/** Older briefs recorded Calendar and Gmail failures together. */
export const unreadSourceSchema = z.union([briefSourceSchema, z.literal("google")]);

export const briefSchema = z.object({
  /** The day it is for (YYYY-MM-DD), in the person's time zone. */
  date: z.string(),
  createdAt: z.string(),
  summary: z.string(),
  points: z.array(briefPointSchema),
  unread: z.array(unreadSourceSchema),
});
export type Brief = z.infer<typeof briefSchema>;

/** The person's brief settings (My settings). `available`: the installation has an AI model. */
export const briefSettingsSchema = z.object({
  available: z.boolean(),
  preferences: briefPreferencesSchema,
  sourceStates: z.record(briefSourceSchema, sourceStateSchema),
  /** Without an account, confirm the sources to start automatic briefs. */
  needsSetup: z.boolean(),
});
export type BriefSettings = z.infer<typeof briefSettingsSchema>;

/**
 * Today's brief:
 * - unavailable: the installation has no AI model
 * - off: the person turned it off
 * - no_sources: all sources turned off, today's finished brief stays visible
 * - scheduled: it will be written at `scheduledAt` (in the past: in the next minutes);
 *   null: not today. A button writes it now.
 * - writing: being written
 * - ready: `brief` is today's
 * - failed: writing it failed; the person can try again
 */
export const briefStateSchema = z.object({
  state: z.enum(["unavailable", "off", "no_sources", "scheduled", "writing", "ready", "failed"]),
  brief: briefSchema.nullable(),
  scheduledAt: z.string().nullable(),
});
export type BriefState = z.infer<typeof briefStateSchema>;
