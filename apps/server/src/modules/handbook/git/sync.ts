import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { lastSegment, parentPath } from "@hub/shared/handbook/paths";
import { drizzle } from "drizzle-orm/node-postgres";
import { getDb, getPool, schema, type Db, type DbOrTx } from "../../../db/client";
import { isDatabaseUnavailable } from "../../../db/outage";
import { AppError } from "../../../http/errors";
import { logger } from "../../../logger";
import {
  createLivePage,
  deleteLivePage,
  lockAnyPage,
  lockPage,
  lockSpaceForWrite,
  restoreDeletedPage,
  saveLivePage,
  type Author,
} from "../pages/core";
import { gitSources, pages, spaces } from "../schema";
import type { GitSourceRow } from "./source";
import { schemaOf, type SpaceRow } from "../spaces/access";
import { GitHubError, githubClient, type GitHubClient, type Head } from "./github";
import { IMPORT_VERSION, lastImport, planImport, type ImportPlan, type TreeEntry } from "./import";

/*
 * Keeps spaces from GitHub in step with their repositories (docs/handbook.md,
 * "Spaces from GitHub"). The worker's job runs every minute and syncs the
 * spaces that are due: a push or a change of the settings asked for it, or
 * nobody looked at the repository for a day. One space at a time, under an
 * advisory lock, so two workers never sync the same space.
 *
 * A sync reads the head of the default branch; the same commit as last
 * time changes nothing. Otherwise it reads the tree, downloads only the
 * files whose blob changed (and those `planImport` asks for), and writes
 * the pages in one transaction through the page core, as the author
 * "GitHub": new pages (parents first), changed ones, and deletions of pages
 * no longer in the repository (deepest first).
 */

/** A day: every space from GitHub is checked at least this often. */
const CHECK_EVERY = sql`interval '24 hours'`;
/** Spaces one run of the job takes on; the next run (a minute later) takes the rest. */
const SPACES_PER_RUN = 20;
/** Downloads at once. */
const PARALLEL_DOWNLOADS = 4;

/** The sync's message for a failure that is not GitHub's. */
const FAILED = "The sync failed; the Hub tries again with the next push or within a day";

export type SyncResult =
  | { status: "unchanged" | "outdated" | "locked" | "not_due" }
  | {
      status: "synced";
      created: number;
      updated: number;
      deleted: number;
      downloaded: number;
      skipped: number;
    }
  | { status: "failed"; code: string };

/** SQL condition on `handbook_git_sources` (joined with its space): the space is due for a sync. */
function due() {
  return and(
    isNull(spaces.archivedAt),
    or(
      isNotNull(gitSources.syncRequestedAt),
      isNull(gitSources.checkedAt),
      lt(gitSources.checkedAt, sql`now() - ${CHECK_EVERY}`),
    ),
  );
}

/** The request to sync is answered: only requests made before the sync started (newer pushes stay). */
function answeredRequest(startedAt: Date) {
  return sql`case when ${gitSources.syncRequestedAt} <= ${startedAt.toISOString()}::timestamptz then null else ${gitSources.syncRequestedAt} end`;
}

/**
 * Runs `work` while this process holds the space's sync lock; "locked" when
 * another one holds it. `work` gets the lock's connection: a sync needs no
 * second one (DATABASE_POOL_SIZE may be 1).
 */
async function withSyncLock<T>(spaceId: string, work: (db: Db) => Promise<T>): Promise<T | "locked"> {
  const client = await getPool().connect();
  const key = `hub:handbook-git:${spaceId}`;
  let broken: Error | undefined;
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtext($1)) as locked",
      [key],
    );
    if (!rows[0]?.locked) return "locked";
    try {
      return await work(drizzle(client, { schema }));
    } finally {
      // A connection that cannot unlock is closed, which ends the lock too.
      await client.query("select pg_advisory_unlock(hashtext($1))", [key]).catch((error: unknown) => {
        broken = error instanceof Error ? error : new Error("unlock failed");
      });
    }
  } finally {
    client.release(broken);
  }
}

/** The settings a sync started with are still the space's: else its result is out of date. */
function sameSettings(a: GitSourceRow, b: GitSourceRow): boolean {
  return (
    a.repository === b.repository &&
    a.directory === b.directory &&
    JSON.stringify(a.include) === JSON.stringify(b.include) &&
    JSON.stringify(a.exclude) === JSON.stringify(b.exclude)
  );
}

async function download(
  github: GitHubClient,
  repository: string,
  entries: TreeEntry[],
  contents: Map<string, string | null>,
) {
  const queue = [...entries];
  const worker = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      contents.set(entry.path, await github.blob(repository, entry.sha));
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_DOWNLOADS, queue.length) }, worker));
}

const depth = (path: string) => path.split("/").length;

/** Writes the planned pages and the new state of the source, in one transaction. */
async function applyPlan(
  db: Db,
  started: GitSourceRow,
  space: SpaceRow,
  plan: ImportPlan,
  head: Head,
  startedAt: Date,
): Promise<{ created: number; updated: number; deleted: number } | "outdated"> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(gitSources)
      .where(eq(gitSources.spaceId, space.id))
      .for("update");
    // The settings changed during the sync: the next sync starts over with them.
    if (!current || !sameSettings(current, started)) return "outdated" as const;
    await lockSpaceForWrite(tx, space.id);
    const author: Author = {
      userId: null,
      via: "git",
      clientName: "GitHub",
      message: `Commit ${head.commit.slice(0, 7)}`,
    };
    const live = await tx
      .select({ id: pages.id, path: pages.path })
      .from(pages)
      .where(and(eq(pages.spaceId, space.id), isNull(pages.deletedAt)));
    const liveByPath = new Map(live.map((page) => [page.path, page.id]));
    let created = 0;
    let updated = 0;
    let deleted = 0;

    const wanted = [...plan.pages].sort(([a], [b]) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));
    for (const [path, page] of wanted) {
      const id = liveByPath.get(path);
      if ("keep" in page) {
        if (!id) throw new AppError(409, "git_page_missing", "A page went missing during the sync");
        continue;
      }
      if (id) {
        const locked = await lockPage(tx, id);
        const saved = await saveLivePage(tx, {
          space,
          page: locked,
          markdown: page.markdown,
          baseRevision: locked.revision,
          author,
        });
        if (saved.changed) updated += 1;
        continue;
      }
      // A page the repository had before keeps its history: it comes back from the trash.
      const restored = await restoreFromTrash(tx, space, path, author);
      if (restored) {
        await saveLivePage(tx, {
          space,
          page: restored,
          markdown: page.markdown,
          baseRevision: restored.revision,
          author,
        });
      } else {
        await createLivePage(tx, {
          space,
          parentPath: parentPath(path),
          slug: lastSegment(path),
          markdown: page.markdown,
          author,
        });
      }
      created += 1;
    }

    const gone = live
      .filter((page) => !plan.pages.has(page.path))
      .sort((a, b) => depth(b.path) - depth(a.path));
    for (const page of gone) {
      await deleteLivePage(tx, { space, page: await lockPage(tx, page.id), author });
      deleted += 1;
    }

    await tx
      .update(gitSources)
      .set({
        commit: head.commit,
        branch: head.branch,
        files: plan.files,
        skipped: plan.skipped,
        importVersion: IMPORT_VERSION,
        syncedAt: sql`now()`,
        checkedAt: sql`now()`,
        error: null,
        errorCode: null,
        errorDetails: null,
        syncRequestedAt: answeredRequest(startedAt),
      })
      .where(eq(gitSources.spaceId, space.id));
    return { created, updated, deleted };
  });
}

/** The page the sync deleted last at this path, back from the trash; null when there is none. */
async function restoreFromTrash(tx: DbOrTx, space: SpaceRow, path: string, author: Author) {
  const [trashed] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.spaceId, space.id), eq(pages.path, path), isNotNull(pages.deletedAt)))
    .orderBy(sql`${pages.deletedAt} desc`)
    .limit(1);
  if (!trashed) return null;
  const page = await lockAnyPage(tx, trashed.id);
  if (!page?.deletedAt) return null;
  return restoreDeletedPage(tx, { space, page, author, checkFile: false });
}

/** Syncs one space from GitHub now (the caller holds its lock). Failures are stored on the source. */
export async function syncSpace(spaceId: string, db: Db = getDb()): Promise<SyncResult> {
  const [row] = await db
    .select({ source: gitSources, space: spaces })
    .from(gitSources)
    .innerJoin(spaces, eq(spaces.id, gitSources.spaceId))
    .where(eq(gitSources.spaceId, spaceId));
  if (!row) return { status: "not_due" };
  const { source, space } = row;
  const [clock] = (await db.execute<{ now: Date | string }>(sql`select now() as now`)).rows;
  const startedAt = new Date(clock!.now);
  try {
    const github = githubClient();
    const head = await github.head(source.repository);
    const last = lastImport(source, head.commit);
    if (last.upToDate) {
      await db
        .update(gitSources)
        .set({
          branch: head.branch,
          checkedAt: sql`now()`,
          error: null,
          errorCode: null,
          errorDetails: null,
          syncRequestedAt: answeredRequest(startedAt),
        })
        .where(eq(gitSources.spaceId, spaceId));
      return { status: "unchanged" };
    }
    const tree = await github.tree(source.repository, head.tree);
    const live = await db
      .select({ path: pages.path })
      .from(pages)
      .where(and(eq(pages.spaceId, spaceId), isNull(pages.deletedAt)));
    const contents = new Map<string, string | null>();
    let plan: ImportPlan | undefined;
    // Changed files first, then files the plan needs because of them; it settles after two rounds.
    for (let round = 0; round < 4 && !plan; round += 1) {
      const result = planImport({
        space: space.slug,
        webUrl: github.webUrl,
        repository: source.repository,
        branch: head.branch,
        directory: source.directory,
        include: source.include,
        exclude: source.exclude,
        tree,
        previous: last.previous,
        previousSkipped: last.previousSkipped,
        livePaths: new Set(live.map((page) => page.path)),
        contents,
        schema: schemaOf(space),
      });
      if ("plan" in result) plan = result.plan;
      else await download(github, source.repository, result.need, contents);
    }
    if (!plan) throw new Error("the import did not settle");
    const applied = await applyPlan(db, source, space, plan, head, startedAt);
    if (applied === "outdated") return { status: "outdated" };
    const result = {
      status: "synced" as const,
      ...applied,
      downloaded: contents.size,
      skipped: plan.skipped.length,
    };
    logger.info({ space: spaceId, ...result }, "space synced from GitHub");
    return result;
  } catch (error) {
    if (isDatabaseUnavailable(error)) throw error;
    let code = "sync_failed";
    let message = FAILED;
    let status: number | undefined;
    if (error instanceof GitHubError) {
      code = error.code;
      message = error.message;
      status = error.status;
    } else if (error instanceof AppError) {
      code = error.code;
      message = `${FAILED}: ${error.message}`;
    }
    if (code === "sync_failed")
      logger.error({ err: error, space: spaceId, code }, "space from GitHub not synced");
    else logger.warn({ space: spaceId, code }, "space from GitHub not synced");
    await db
      .update(gitSources)
      .set({
        error: message,
        errorCode: code,
        errorDetails: { repository: source.repository, ...(status === undefined ? {} : { status }) },
        checkedAt: sql`now()`,
        syncRequestedAt: answeredRequest(startedAt),
      })
      .where(eq(gitSources.spaceId, spaceId));
    return { status: "failed", code };
  }
}

/** Syncs the space when it is still due and no other worker syncs it. */
export async function syncIfDue(spaceId: string): Promise<SyncResult> {
  const result = await withSyncLock(spaceId, async (db) => {
    // Another worker may have synced it since the list was read.
    const [stillDue] = await db
      .select({ id: gitSources.spaceId })
      .from(gitSources)
      .innerJoin(spaces, eq(spaces.id, gitSources.spaceId))
      .where(and(eq(gitSources.spaceId, spaceId), due()));
    return stillDue ? syncSpace(spaceId, db) : ({ status: "not_due" } as const);
  });
  return result === "locked" ? { status: "locked" } : result;
}

/** The worker's job: syncs the spaces from GitHub that are due, one at a time. */
export async function syncGitSpaces(signal?: AbortSignal) {
  const rows = await getDb()
    .select({ id: gitSources.spaceId })
    .from(gitSources)
    .innerJoin(spaces, eq(spaces.id, gitSources.spaceId))
    .where(due())
    .orderBy(sql`${gitSources.syncRequestedAt} asc nulls last`, sql`${gitSources.checkedAt} asc nulls first`)
    .limit(SPACES_PER_RUN);
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (signal?.aborted) break;
    const result = await syncIfDue(row.id);
    counts[result.status] = (counts[result.status] ?? 0) + 1;
  }
  return counts;
}
