import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import { and, asc, eq, sql } from "drizzle-orm";
import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from "fflate";
import { stringify as stringifyYaml } from "yaml";
import { FILES_URL } from "@hub/shared/handbook/paths";
import { config } from "../../config";
import type { DbOrTx } from "../../db/client";
import { files, gitSources, pages } from "./schema";
import { mentionedFileIds, storedFilePath } from "./files";
import { logger } from "../../logger";
import { GitHubError, githubClient, type RepositoryFile } from "./git/github";
import { repositoryImageUrl } from "./git/import";
import { isGitSpace, type SpaceContext } from "./spaces/access";
import { spaceVisibility } from "./spaces/visibility";

type Entry =
  | { kind: "text"; name: string; text: string }
  | { kind: "file"; name: string; fileId: string; path: string }
  | { kind: "image"; name: string; repository: string; commit: string; path: string };

/**
 * Exports a space as a zip: `<path>.md` for every live page (sub-pages in
 * folders named like their page), `_space.yaml` with the space's settings
 * and page order, and every upload these texts use as
 * `files/<id>/<name>`. Links to uploads become `/files/<id>/<name>`, which
 * points there when the zip's folder is the root. Drafts only for editors.
 * A space from GitHub has images from its repository instead, which the Hub
 * reads from GitHub (git/images.ts): those the exported texts show go into
 * `files/github/<path>`, and their links point there.
 *
 * Reads the database before it answers; the zip itself streams, one file
 * after another, as the client takes it.
 */
export async function exportSpace(db: DbOrTx, context: SpaceContext): Promise<ReadableStream<Uint8Array>> {
  const { space } = context;
  const rows = await db
    .select({ path: pages.path, title: pages.title, position: pages.position, markdown: pages.markdown })
    .from(pages)
    .where(and(eq(pages.spaceId, space.id), spaceVisibility(context).livePages()))
    .orderBy(asc(pages.path));
  const [source] = isGitSpace(space)
    ? await db.select().from(gitSources).where(eq(gitSources.spaceId, space.id))
    : [];
  const imageUrl = repositoryImageUrl(space.slug, "");
  const shownImages = new Set<string>();
  const entries: Entry[] = rows.map((row) => {
    let text = row.markdown.replaceAll(`${FILES_URL}/`, "/files/");
    if (source) {
      const parts = text.split(imageUrl);
      for (const part of parts.slice(1)) {
        const path = /^[\w.~!*'%/-]+/.exec(part)?.[0];
        if (path) shownImages.add(decode(path));
      }
      text = parts.join("/files/github/");
    }
    return { kind: "text", name: `${row.path}.md`, text };
  });
  const order = [...rows]
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title))
    .map((row) => row.path);
  entries.push({
    kind: "text",
    name: "_space.yaml",
    text: stringifyYaml(
      {
        name: space.name,
        description: space.description,
        properties: space.properties,
        pageTypes: space.pageTypes,
        order,
      },
      { lineWidth: 0 },
    ),
  });

  const ids = mentionedFileIds(entries.map((entry) => (entry.kind === "text" ? entry.text : null)));
  const uploads =
    ids.length === 0
      ? []
      : await db
          .select({ id: files.id, name: files.name, storageKey: files.storageKey })
          .from(files)
          // Only the space's own uploads: another space's are for its readers (routes/files.ts).
          .where(and(eq(files.spaceId, space.id), sql`${files.id} = any(${sql.param(ids)}::uuid[])`))
          .orderBy(asc(files.id));
  for (const upload of uploads) {
    entries.push({
      kind: "file",
      name: `files/${upload.id}/${upload.name}`,
      fileId: upload.id,
      path: storedFilePath(upload.storageKey),
    });
  }
  if (source?.commit) {
    // Only images the texts show that a page shows (git/images.ts): never other files of the repository.
    const noted = new Set(Object.values(source.files).flatMap((file) => file.images ?? []));
    for (const path of [...shownImages].filter((image) => noted.has(image)).sort()) {
      entries.push({
        kind: "image",
        name: `files/github/${path}`,
        repository: source.repository,
        commit: source.commit,
        path,
      });
    }
  }
  return ReadableStream.from(zipStream(entries, space.id));
}

/** An upload's bytes from disk; null (logged) when it is missing there. */
async function uploadBytes(entry: Extract<Entry, { kind: "file" }>, spaceId: string) {
  const found = await stat(entry.path).then(
    (info) => info.isFile(),
    () => false,
  );
  if (found) return createReadStream(entry.path, { highWaterMark: 256 * 1024 });
  logger.warn({ fileId: entry.fileId, spaceId }, "export left out an upload missing on disk");
  return null;
}

function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * An image's bytes from the repository, at the synced commit, read whole
 * (at most `MAX_UPLOAD_MB`) before they go into the zip: when GitHub does
 * not send it, or breaks off, the image is left out (logged), not the export.
 */
async function imageBytes(entry: Extract<Entry, { kind: "image" }>, spaceId: string) {
  let file: RepositoryFile | null;
  try {
    file = await githubClient().file(entry.repository, entry.path, entry.commit);
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error;
    logger.warn(
      { spaceId, code: error.code, status: error.status },
      "export left out an image GitHub did not send",
    );
    return null;
  }
  if (!file) {
    logger.warn({ spaceId }, "export left out an image the repository does not have");
    return null;
  }
  if ((file.size ?? 0) > config().MAX_UPLOAD_MB * 1024 * 1024) {
    await file.body.cancel();
    logger.warn({ spaceId, size: file.size }, "export left out an image larger than MAX_UPLOAD_MB");
    return null;
  }
  try {
    return [new Uint8Array(await new Response(file.body).arrayBuffer())];
  } catch (error) {
    logger.warn({ err: error, spaceId }, "export left out an image GitHub broke off");
    return null;
  }
}

/**
 * The zip of `entries`, chunk by chunk: the next file is read and packed
 * only when the client took what came before. Texts are compressed;
 * uploads and images are stored as they are (images are compressed
 * already). An upload missing on disk, or an image GitHub does not send, is
 * left out and logged.
 */
async function* zipStream(entries: Entry[], spaceId: string): AsyncGenerator<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure ??= error;
    else chunks.push(chunk);
  });
  const ready = function* () {
    if (failure) throw failure;
    yield* chunks.splice(0);
  };
  try {
    for (const entry of entries) {
      if (entry.kind === "text") {
        const file = new ZipDeflate(entry.name, { level: 6 });
        zip.add(file);
        file.push(strToU8(entry.text), true);
        yield* ready();
        // Other requests get their turn between files.
        await nextTurn();
        continue;
      }
      const bytes =
        entry.kind === "file" ? await uploadBytes(entry, spaceId) : await imageBytes(entry, spaceId);
      if (!bytes) continue;
      const file = new ZipPassThrough(entry.name);
      zip.add(file);
      for await (const chunk of bytes) {
        file.push(chunk as Uint8Array);
        yield* ready();
      }
      file.push(new Uint8Array(0), true);
      yield* ready();
    }
    zip.end();
    yield* ready();
  } catch (error) {
    logger.error({ err: error, spaceId }, "space export failed");
    zip.terminate();
    throw error;
  }
}
