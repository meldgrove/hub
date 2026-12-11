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

export default router;
