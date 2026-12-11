import { and, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "../../../db/client";
import { AppError, notFound } from "../../../http/errors";
import { logger } from "../../../logger";
import { gitSources, pages } from "../schema";
import { isGitSpace, type SpaceContext } from "../spaces/access";
import { spaceVisibility } from "../spaces/visibility";
import { GitHubError, githubClient, type RepositoryFile } from "./github";
import { repositoryImageType } from "./import";

/*
 * Images of spaces from GitHub (docs/handbook.md, "Links and images"). The
 * sync points the images of its pages at the Hub (`repositoryImageUrl`) and
 * notes which images each page shows; the Hub reads them from the
 * repository with the GitHub App's token, so readers see them also when the
 * repository is private. Only the images of pages the person may see: never
 * other files of the repository, which the filters may have kept out.
 */

/**
 * An image a page of the space shows, at the commit its pages are from.
 * `version` names its content: its blob, or the commit when the sync did not note the blob.
 */
export type RepositoryImage = {
  repository: string;
  commit: string;
  path: string;
  contentType: string;
  version: string;
};

/** The image at this repository path, when a page the viewer sees shows it; 404 otherwise. */
export async function shownImage(db: DbOrTx, context: SpaceContext, path: string): Promise<RepositoryImage> {
  const contentType = repositoryImageType(path);
  if (!isGitSpace(context.space) || !contentType) throw notFound();
  const [source] = await db.select().from(gitSources).where(eq(gitSources.spaceId, context.space.id));
  if (!source?.commit) throw notFound();
  const files = Object.values(source.files).filter(
    (file) => file.path !== null && file.images?.includes(path),
  );
  const showing = files.map((file) => file.path!);
  if (showing.length === 0) throw notFound();
  const [page] = await db
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.spaceId, context.space.id),
        inArray(pages.path, showing),
        spaceVisibility(context).livePages(),
      ),
    )
    .limit(1);
  if (!page) throw notFound();
  const blob = files.find((file) => file.imageBlobs?.[path])?.imageBlobs?.[path];
  return {
    repository: source.repository,
    commit: source.commit,
    path,
    contentType,
    version: blob ?? source.commit,
  };
}

/** The image's bytes from GitHub; 404 when the commit has no such file, 502 when GitHub fails. */
export async function readImage(image: RepositoryImage): Promise<RepositoryFile> {
  let file: RepositoryFile | null;
  try {
    file = await githubClient().file(image.repository, image.path, image.commit);
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error;
    logger.warn({ code: error.code, status: error.status }, "image of a space from GitHub not read");
    throw new AppError(502, "github_unavailable", "GitHub did not send the image. Try again later.");
  }
  if (!file) throw notFound();
  return file;
}
