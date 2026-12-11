import {
  knownSyncErrorCode,
  type GitRule,
  type GitSettings,
  type GitSource,
  type GitSyncErrorCode,
  type GitSyncErrorDetails,
} from "@hub/shared/api/handbook/git";

/*
 * The form of a space from GitHub (docs/handbook.md, "Spaces from GitHub"):
 * the repository, a folder and the filters, rules on the files' frontmatter.
 * A rule is a row of a key and its values, separated by commas.
 */

export type RuleRow = { id: string; key: string; values: string };

export type GitForm = {
  repository: string;
  directory: string;
  include: RuleRow[];
  exclude: RuleRow[];
};

let nextRow = 0;

/** An empty rule, or one with this key and values. */
export function ruleRow(key = "", values = ""): RuleRow {
  nextRow += 1;
  return { id: `rule-${nextRow}`, key, values };
}

export function emptyGitForm(): GitForm {
  return { repository: "", directory: "", include: [], exclude: [] };
}

/** The form of a space's current settings. */
export function gitFormOf(
  source: Pick<GitSource, "repository" | "directory" | "include" | "exclude">,
): GitForm {
  const rows = (rules: GitRule[]) => rules.map((rule) => ruleRow(rule.key, rule.values.join(", ")));
  return {
    repository: source.repository,
    directory: source.directory,
    include: rows(source.include),
    exclude: rows(source.exclude),
  };
}

/** The values of a row: separated by commas, trimmed, without empty ones. */
export function ruleValues(values: string): string[] {
  return values
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/** The rules of these rows; rows left empty are no rules. */
export function rulesOf(rows: RuleRow[]): GitRule[] {
  return rows
    .filter((row) => row.key.trim() || ruleValues(row.values).length > 0)
    .map((row) => ({ key: row.key.trim(), values: ruleValues(row.values) }));
}

/** What the API gets: the repository, the folder and the rules. */
export function gitSettingsOf(form: GitForm): GitSettings {
  return {
    repository: form.repository.trim(),
    directory: form.directory.trim(),
    include: rulesOf(form.include),
    exclude: rulesOf(form.exclude),
  };
}

/** Rules in words, e.g. "visibility = public, staff; agent.can_answer = true". */
export function rulesText(rules: GitRule[]): string {
  return rules.map((rule) => `${rule.key} = ${rule.values.join(", ")}`).join("; ");
}

/** The first 7 characters of a commit, as GitHub shows it. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/**
 * The state of a space's sync: failed (only those who manage it see why,
 * as a code and what it names), waiting for its first sync, or synced (a
 * sync may be due).
 */
export type SyncState =
  | {
      kind: "failed";
      code: GitSyncErrorCode;
      details: GitSyncErrorDetails;
      checkedAt: string | null;
      pending: boolean;
    }
  | { kind: "first"; pending: boolean }
  | { kind: "synced"; checkedAt: string | null; commit: string; pending: boolean };

export function syncStateOf(source: GitSource): SyncState {
  const pending = source.syncRequestedAt !== null;
  if (source.errorCode || source.error) {
    return {
      kind: "failed",
      // Unknown codes, and failures stored before the codes, read as a failed sync.
      code: knownSyncErrorCode(source.errorCode),
      details: { repository: source.repository, ...source.errorDetails },
      checkedAt: source.checkedAt,
      pending,
    };
  }
  if (!source.commit) return { kind: "first", pending };
  return { kind: "synced", checkedAt: source.checkedAt, commit: shortCommit(source.commit), pending };
}
