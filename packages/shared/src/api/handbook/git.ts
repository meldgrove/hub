import { z } from "zod";

/*
 * Spaces from GitHub (docs/handbook.md, "Spaces from GitHub"): a
 * repository's Markdown files are the read-only pages of a space. Admins
 * choose the repository, a directory in it, and filter rules on the files'
 * frontmatter; the Hub syncs on every push to the default branch and checks
 * once a day.
 */

/** "owner/name" of a GitHub repository. */
export const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const MAX_GIT_RULES = 20;
export const MAX_GIT_RULE_VALUES = 50;
/** Files the Hub could not take as pages, listed for the space's owners (the first ones). */
export const MAX_GIT_SKIPPED = 100;

export const repositorySchema = z
  .string()
  .trim()
  .min(1, "Add the repository as owner/name")
  .max(200)
  .regex(REPOSITORY_PATTERN, "Use owner/name, e.g. example-org/handbook")
  .refine((value) => !value.split("/").some((part) => part === "." || part === ".."), "Use owner/name");

/** A folder of the repository: only its files become pages. "" for the whole repository. */
export const gitDirectorySchema = z
  .string()
  .trim()
  .max(400)
  .refine((value) => !value.startsWith("/"), "Start without a slash, e.g. docs")
  .refine((value) => !value.split("/").includes(".."), "Use a folder inside the repository")
  .refine((value) => !value.includes("\\"), "Use / between folders")
  .transform((value) =>
    value
      .replace(/\/{2,}/g, "/")
      .replace(/^(?:\.\/)+/, "")
      .replace(/^\.$/, "")
      .replace(/\/+$/, ""),
  );

/**
 * A rule on a file's frontmatter: it matches when the value at `key` (dotted
 * for nested keys, e.g. agent.can_answer), or any item of a list there,
 * equals one of `values` as text (true, 3).
 */
export const gitRuleSchema = z.object({
  key: z.string().trim().min(1, "Add a key").max(100),
  values: z
    .array(z.string().trim().min(1).max(200))
    .min(1, "Add at least one value")
    .max(MAX_GIT_RULE_VALUES),
});
export type GitRule = z.infer<typeof gitRuleSchema>;

const rulesSchema = z.array(gitRuleSchema).max(MAX_GIT_RULES);

/**
 * Where a space's pages come from. A file is a page when it matches one of
 * the `include` rules (or there are none) and none of the `exclude` rules.
 */
export const gitSettingsSchema = z.object({
  repository: repositorySchema,
  directory: gitDirectorySchema.default(""),
  include: rulesSchema.default([]),
  exclude: rulesSchema.default([]),
});
export type GitSettings = z.infer<typeof gitSettingsSchema>;

/** Why a file could not become a page, for the web app to say it in the person's language. */
export const GIT_SKIP_CODES = [
  "path_taken",
  "too_large",
  "not_text",
  "frontmatter_invalid",
  "too_deep",
  "path_too_long",
  "path_invalid",
  "text_refused",
] as const;
export type GitSkipCode = (typeof GIT_SKIP_CODES)[number];

/** A stored code the web app has words for; null for others (it shows the reason in English). */
export function knownSkipCode(code: string | null | undefined): GitSkipCode | null {
  return (GIT_SKIP_CODES as readonly string[]).includes(code ?? "") ? (code as GitSkipCode) : null;
}

/** A file the last sync could not take as a page, and why. */
export const gitSkippedSchema = z.object({
  file: z.string(),
  /** Why, in English; for `text_refused`, the Handbook's own words. */
  reason: z.string(),
  /** The same as a code, and what it names: the file with the same page path, the limit. */
  code: z.string().optional(),
  details: z.object({ file: z.string().optional(), limit: z.number().int().optional() }).optional(),
});
export type GitSkipped = z.infer<typeof gitSkippedSchema>;

/** A space's repository and the state of its sync. */
/**
 * Why a sync failed, for the web app to say it in the person's language:
 * the GitHub client's codes and the sync's own. Other codes (rare, from
 * deeper down) read as `sync_failed`.
 */
export const GIT_SYNC_ERROR_CODES = [
  "sync_failed",
  "git_page_missing",
  "github_not_set_up",
  "github_key_invalid",
  "github_unauthorized",
  "github_no_access",
  "github_no_branch",
  "github_tree_truncated",
  "github_rate_limited",
  "github_timeout",
  "github_unreachable",
  "github_invalid_response",
  "github_error",
] as const;
export type GitSyncErrorCode = (typeof GIT_SYNC_ERROR_CODES)[number];

/** A stored code the web app has words for; others read as a failed sync. */
export function knownSyncErrorCode(code: string | null | undefined): GitSyncErrorCode {
  return (GIT_SYNC_ERROR_CODES as readonly string[]).includes(code ?? "")
    ? (code as GitSyncErrorCode)
    : "sync_failed";
}

/** What the text of a failed sync names, for the web app to say it in the person's language. */
export const gitSyncErrorDetailsSchema = z.object({
  repository: z.string().optional(),
  /** GitHub's HTTP status. */
  status: z.number().int().optional(),
});
export type GitSyncErrorDetails = z.infer<typeof gitSyncErrorDetailsSchema>;

export const gitSourceSchema = z.object({
  repository: z.string(),
  /** Where people open the repository: on github.com, or on the GitHub Enterprise Server. */
  url: z.string(),
  directory: z.string(),
  include: z.array(gitRuleSchema),
  exclude: z.array(gitRuleSchema),
  /** The commit the pages are from; null before the first sync. */
  commit: z.string().nullable(),
  /** A sync is due (a push, a change of the settings, or someone asked). */
  syncRequestedAt: z.string().nullable(),
  /** The last time the Hub looked at the repository, and the last time pages changed from it. */
  checkedAt: z.string().nullable(),
  syncedAt: z.string().nullable(),
  /** Why the last sync failed, in English; only for those who manage the space. */
  error: z.string().nullable().optional(),
  /**
   * The same as a code, e.g. `github_no_access`, and what it names: the web
   * app says it in the person's language. Only for those who manage the space.
   */
  errorCode: z.string().nullable().optional(),
  errorDetails: gitSyncErrorDetailsSchema.nullable().optional(),
  /** Files left out because of a problem (not by the filters); only for those who manage the space. */
  skipped: z.array(gitSkippedSchema).optional(),
});
export type GitSource = z.infer<typeof gitSourceSchema>;

/** What the webhook answers GitHub. */
export const gitHookReceiptSchema = z.object({ ok: z.boolean(), message: z.string() });
export type GitHookReceipt = z.infer<typeof gitHookReceiptSchema>;
