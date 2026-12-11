import { Readable } from "node:stream";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getDb } from "../../../db/client";
import type { AppEnv } from "../../../http/env";
import { badRequest, notFound } from "../../../http/errors";
import { idParam } from "../../../http/middleware";
import { principalOf } from "../principal";
import { canReadSpace, requireAbility, spaceContext } from "../spaces/access";
import { isInlineImage, readStoredFile, saveUpload } from "../files";
import { readImage, shownImage } from "../git/images";
import { files } from "../schema";
import { multipartBody } from "./util";

const router = new Hono<AppEnv>();

/** Uploads a file of a space (multipart field `file`); pages link to its URL. Agents may upload too. */
router.post("/spaces/:space/files", async (c) => {
  const actor = principalOf(c);
  const context = await spaceContext(getDb(), actor, c.req.param("space"));
  requireAbility(context, "propose");
  const body = await multipartBody(c);
  const file = body.file;
  if (!(file instanceof File)) throw badRequest("Choose a file");
  return c.json(await saveUpload(context.space.id, actor.id, file), 201);
});

/**
 * An upload, for the people who may read its space: PNG, JPEG, GIF and
 * WebP inline, everything else (SVG too) as a download, never sniffed.
 */
router.get("/files/:id/:name", async (c) => {
  const principal = principalOf(c);
  const [row] = await getDb()
    .select()
    .from(files)
    .where(eq(files.id, idParam(c)));
  if (!row || !(await canReadSpace(getDb(), principal.id, row.spaceId))) throw notFound();
  const inline = isInlineImage(row.contentType);
  const encoded = encodeURIComponent(row.name);
  const ascii = row.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  c.header("content-type", inline ? row.contentType : "application/octet-stream");
  c.header("content-length", String(row.size));
  c.header(
    "content-disposition",
    `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
  );
  c.header("x-content-type-options", "nosniff");
  return c.body(Readable.toWeb(readStoredFile(row)) as ReadableStream);
});

/** `Content-Disposition` with the file's name, in ASCII and in full. */
function disposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * An image of a space from GitHub (`repositoryImageUrl`), for the people who
 * see a page that shows it, read from the repository with the GitHub App's
 * token. Browsers keep it and ask again each time, with the image's blob as
 * ETag: an image costs a GitHub call only when it changed. SVG goes out as a
 * download: an `<img>` shows it, a tab of the Hub never runs it.
 */
router.get("/spaces/:space/git/raw/:path{.+}", async (c) => {
  const context = await spaceContext(getDb(), principalOf(c), c.req.param("space"));
  const image = await shownImage(getDb(), context, c.req.param("path"));
  const etag = `"${image.version}"`;
  const cache = { "cache-control": "private, no-cache", etag };
  const known = (c.req.header("if-none-match") ?? "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  if (known.includes(etag)) return c.body(null, 304, cache);
  const file = await readImage(image);
  const name = image.path.split("/").at(-1)!;
  return c.body(file.body, 200, {
    ...cache,
    "content-type": image.contentType,
    ...(file.size === null ? {} : { "content-length": String(file.size) }),
    "content-disposition": disposition(isInlineImage(image.contentType) ? "inline" : "attachment", name),
    "x-content-type-options": "nosniff",
  });
});

export default router;
