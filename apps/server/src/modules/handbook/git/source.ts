import { eq, inArray, sql } from "drizzle-orm";
import type { GitRule, GitSettings, GitSource } from "@hub/shared/api/handbook/git";
import { config, githubWebUrl } from "../../../config";
import type { Db, DbOrTx } from "../../../db/client";
import { audit } from "../../../core/audit";
import { validationError } from "../../../http/errors";
import { gitSources } from "../schema";
import { encodePath } from "./import";
import type { Principal } from "../principal";
import { isGitSpace, requireAbility, type SpaceContext, type SpaceRow } from "../spaces/access";

/*
 * The repository of a space from GitHub and the requests to sync it
 * (docs/handbook.md, "Spaces from GitHub"). Superadmins choose the repository,
 * the directory and the filters: they decide what the space's readers see.
 * Owners and admins ask for a sync now; pushes ask through the webhook.
 */

export type GitSourceRow = typeof gitSources.$inferSelect;

const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** The repository on GitHub (or GitHub Enterprise Server). */
const repositoryUrl = (repository: string) =>
  `${config().github?.webUrl ?? githubWebUrl(config().GITHUB_API_URL)}/${repository}`;

/** A space's repository and sync, as the API shows it; errors and skipped files only for those who manage it. */
export function gitSourceView(row: GitSourceRow, manager: boolean): GitSource {
  return {
    repository: row.repository,
    url: repositoryUrl(row.repository),
    directory: row.directory,
    include: row.include,
    exclude: row.exclude,
    commit: row.commit,
    syncRequestedAt: iso(row.syncRequestedAt),
    checkedAt: iso(row.checkedAt),
    syncedAt: iso(row.syncedAt),
    ...(manager
      ? { error: row.error, errorCode: row.errorCode, errorDetails: row.errorDetails, skipped: row.skipped }
      : {}),
  };
}

/**
 * The file a page of a space from GitHub comes from, on GitHub, on the
 * default branch: where people change it. Null for a folder's page without
 * a file of its own, and until a sync has seen the branch.
 */
export async function gitFileUrl(db: DbOrTx, spaceId: string, path: string): Promise<string | null> {
  const { rows } = await db.execute<{ repository: string; branch: string | null; file: string }>(sql`
    select source.repository, source.branch, file.key as file
    from ${gitSources} source, jsonb_each(source.files) file
    where source.space_id = ${spaceId} and file.value->>'path' = ${path}
    limit 1`);
  const [row] = rows;
  if (!row?.branch) return null;
  return `${repositoryUrl(row.repository)}/blob/${encodePath(row.branch)}/${encodePath(row.file)}`;
}

/** The sources of these spaces, by space ID. */
export async function gitSourcesOf(db: DbOrTx, spaceIds: string[]): Promise<Map<string, GitSourceRow>> {
  if (spaceIds.length === 0) return new Map();
  const rows = await db.select().from(gitSources).where(inArray(gitSources.spaceId, spaceIds));
  return new Map(rows.map((row) => [row.spaceId, row]));
}

const rules = (list: GitRule[]) => (list.length === 1 ? "1 rule" : `${list.length} rules`);

/** The settings in words, for the audit log. */
export function describeSettings(settings: GitSettings): string {
  return `${settings.repository}${settings.directory ? `, directory ${settings.directory}` : ""}, include ${rules(settings.include)}, exclude ${rules(settings.exclude)}`;
}

/** The source of a new space from GitHub; its first sync is due at once. */
export async function createGitSource(tx: DbOrTx, spaceId: string, settings: GitSettings) {
  await tx.insert(gitSources).values({ spaceId, ...settings, syncRequestedAt: sql`now()` });
}

/** 422 for a space that does not come from GitHub. */
function requireGit(space: SpaceRow) {
  if (!isGitSpace(space)) {
    throw validationError(
      { repository: "This space does not come from GitHub" },
      "This space does not come from GitHub",
    );
  }
}

/**
 * Changes the repository, directory or filters (superadmins). Any change starts
 * over: the next sync reads every file again.
 */
export async function putGitSettings(db: Db, actor: Principal, context: SpaceContext, input: GitSettings) {
  requireGit(context.space);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(gitSources)
      .where(eq(gitSources.spaceId, context.space.id))
      .for("update");
    if (!current) {
      await createGitSource(tx, context.space.id, input);
    } else {
      const same =
        current.repository === input.repository &&
        current.directory === input.directory &&
        JSON.stringify(current.include) === JSON.stringify(input.include) &&
        JSON.stringify(current.exclude) === JSON.stringify(input.exclude);
      if (same) return;
      await tx
        .update(gitSources)
        .set({
          ...input,
          commit: null,
          branch: null,
          files: {},
          skipped: [],
          syncRequestedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(gitSources.spaceId, context.space.id));
    }
    await audit(tx, actor, {
      action: "space.git_changed",
      entityType: "space",
      entityId: context.space.id,
      summary: `Set the space ${context.space.name} to come from GitHub: ${describeSettings(input)}`,
    });
  });
}

/** Asks for a sync of a space now (owners and admins); the worker runs it within a minute. */
export async function requestGitSync(db: Db, context: SpaceContext): Promise<GitSourceRow> {
  requireAbility(context, "manage");
  requireGit(context.space);
  const [row] = await db
    .update(gitSources)
    .set({ syncRequestedAt: sql`now()` })
    .where(eq(gitSources.spaceId, context.space.id))
    .returning();
  if (!row) throw validationError({}, "This space has no repository yet");
  return row;
}

/** A push to the repository's default branch: its spaces sync. Returns how many. */
export async function requestSyncOfRepository(db: DbOrTx, repository: string): Promise<number> {
  const rows = await db
    .update(gitSources)
    .set({ syncRequestedAt: sql`now()` })
    .where(sql`lower(${gitSources.repository}) = lower(${repository})`)
    .returning({ id: gitSources.spaceId });
  return rows.length;
}
