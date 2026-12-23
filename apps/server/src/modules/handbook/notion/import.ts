import { posix } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { unzipSync } from "fflate";
import { pageUrl } from "@hub/shared/handbook/paths";
import { config } from "../../../config";
import type { Db } from "../../../db/client";
import { badRequest, conflict } from "../../../http/errors";
import { closeChangeSet, createChangeSet, putPage, submitChangeSet } from "../changes/service";
import { saveUpload } from "../files";
import type { Principal } from "../principal";
import { pages } from "../schema";
import { requireAbility, spaceContext } from "../spaces/access";
import { spaceVisibility } from "../spaces/visibility";
import {
  convertNotionExport,
  exportFiles,
  linkedFiles,
  type Conversion,
  type ExportEntry,
  type ImportNote,
} from "./convert";

/*
 * Moves a Notion export into a space as one change set
 * (docs/handbook.md, "Moving pages in from Notion"): the linked images and
 * attachments become uploads of the space, the pages new pages of the
 * change set, which goes to the space's editors for review. Nothing is
 * live before an editor merges it.
 */

/** At most this much unpacked: the export is read into memory. */
export const MAX_EXPORT_BYTES = 1024 * 1024 * 1024;

/** The name the change set and the history show next to the person: "Ada via Notion import". */
export const IMPORT_CLIENT = "Notion import";

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
};

function contentTypeOf(name: string): string {
  const extension = posix.extname(name).slice(1).toLowerCase();
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

/**
 * The files of an export zip. Notion splits large exports into zips inside
 * the zip (`…-Part-1.zip`): those are opened too.
 */
export function readExportZip(data: Uint8Array): ExportEntry[] {
  let total = 0;
  const open = (bytes: Uint8Array): Record<string, Uint8Array> => {
    try {
      return unzipSync(bytes, {
        filter: (file) => {
          total += file.originalSize;
          if (total > MAX_EXPORT_BYTES) throw badRequest("The export is larger than 1 GB unpacked");
          return true;
        },
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AppError") throw error;
      throw badRequest("This is not a zip file");
    }
  };
  const top = Object.entries(open(data));
  const parts = top.filter(([name]) => /\.zip$/i.test(name));
  const others = top.filter(([name]) => !/\.zip$/i.test(name) && !name.endsWith("/"));
  const entries =
    others.length === 0 && parts.length > 0 ? parts.flatMap(([, part]) => Object.entries(open(part))) : top;
  return entries.filter(([name]) => !name.endsWith("/")).map(([path, bytes]) => ({ path, data: bytes }));
}

export type ImportResult = {
  /** The change set's number; null for a dry run. */
  number: number | null;
  url: string | null;
  conversion: Conversion;
  uploads: number;
  /** Linked files that did not become uploads (too large). */
  notUploaded: ImportNote[];
};

/** What the change set's description says: what moved and what the import left out. */
export function describeImport(result: Omit<ImportResult, "number" | "url">, source: string): string {
  const { conversion } = result;
  const lines = [
    `Moved in from the Notion export ${source}: ${conversion.pages.length} pages and ${result.uploads} images and files.`,
    "",
    "Not carried over: comments, page icons and covers, colours, Notion's permissions and its history. Database properties are text in their pages, not properties of the Handbook. Pages of one level are in alphabetical order.",
  ];
  const section = (title: string, notes: ImportNote[]) => {
    if (notes.length === 0) return;
    lines.push("", `**${title}**`, "");
    for (const note of notes.slice(0, 50)) lines.push(`- ${note.source}: ${note.reason}`);
    if (notes.length > 50) lines.push(`- … and ${notes.length - 50} more`);
  };
  section("Left out", [...conversion.skipped, ...result.notUploaded]);
  section("Links that stay as they were", conversion.unresolved);
  section(
    "Pages with HTML, which the Handbook shows as text",
    conversion.html.map((page) => ({ source: page, reason: "check the text" })),
  );
  return lines.join("\n").slice(0, 10_000);
}

/**
 * Imports an export into a space as `principal`, who needs to be able to
 * suggest changes there. With `dryRun`, only converts and reports.
 */
export async function importNotionExport(
  db: Db,
  principal: Principal,
  input: {
    space: string;
    entries: ExportEntry[];
    source: string;
    title?: string;
    dryRun?: boolean;
    submit?: boolean;
  },
): Promise<ImportResult> {
  const context = await spaceContext(db, principal, input.space);
  requireAbility(context, "propose");
  const space = context.space.slug;
  const files = exportFiles(input.entries);
  const planned = convertNotionExport(input.entries, { space, schema: context.schema, fileUrls: new Map() });
  if (planned.pages.length === 0) throw badRequest("The export has no pages to import");

  // Said before anything is uploaded, as far as the person sees the pages. Each page is checked again when it is put in.
  const taken = await db
    .select({ path: pages.path })
    .from(pages)
    .where(
      and(
        eq(pages.spaceId, context.space.id),
        spaceVisibility(context).livePages(),
        inArray(
          pages.path,
          planned.pages.map((page) => page.path),
        ),
      ),
    );
  if (taken.length > 0) {
    const paths = taken.map((row) => row.path).sort();
    throw conflict(
      `The space has pages at these paths already: ${paths.slice(0, 10).join(", ")}`,
      "path_taken",
    );
  }

  const limit = config().MAX_UPLOAD_MB * 1024 * 1024;
  const linked = linkedFiles(input.entries);
  const notUploaded: ImportNote[] = linked
    .filter((path) => files.get(path)!.byteLength > limit)
    .map((path) => ({ source: path, reason: `Larger than ${config().MAX_UPLOAD_MB} MB` }));
  if (input.dryRun) {
    return {
      number: null,
      url: null,
      conversion: planned,
      uploads: linked.length - notUploaded.length,
      notUploaded,
    };
  }

  const fileUrls = new Map<string, string>();
  for (const path of linked) {
    const data = files.get(path)!;
    if (data.byteLength > limit || data.byteLength === 0) continue;
    const name = posix.basename(path);
    const file = new File([data as Uint8Array<ArrayBuffer>], name, { type: contentTypeOf(name) });
    fileUrls.set(path, (await saveUpload(context.space.id, principal.id, file)).url);
  }
  const conversion = convertNotionExport(input.entries, { space, schema: context.schema, fileUrls });
  const result = { conversion, uploads: fileUrls.size, notUploaded };
  const top = conversion.pages[0]!;
  const changeSet = await createChangeSet(db, principal, {
    space,
    title: (input.title ?? `Import from Notion: ${top.title}`).slice(0, 200),
    description: describeImport(result, input.source),
  });
  try {
    for (const page of conversion.pages) {
      await putPage(db, principal, changeSet.number, {
        path: page.path,
        markdown: page.markdown,
        createOnly: true,
      });
    }
    if (input.submit !== false) await submitChangeSet(db, principal, changeSet.number);
  } catch (error) {
    await closeChangeSet(db, principal, changeSet.number).catch(() => undefined);
    throw error;
  }
  const url = new URL(`/handbook/changes/${changeSet.number}`, config().APP_URL).toString();
  return { number: changeSet.number, url, ...result };
}

/** Where a page of the conversion will be, for the dry run's list. */
export function plannedUrl(space: string, path: string): string {
  return new URL(pageUrl(space, path), config().APP_URL).toString();
}
