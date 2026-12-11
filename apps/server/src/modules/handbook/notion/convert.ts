import { posix } from "node:path";
import type { Definition, Image, Link } from "mdast";
import { visit } from "unist-util-visit";
import {
  MAX_PAGE_CHARACTERS,
  newPageFile,
  normalizeNewlines,
  parsePageFile,
  type SpaceSchema,
} from "@hub/shared/handbook/page";
import {
  MAX_PATH_DEPTH,
  MAX_PATH_LENGTH,
  MAX_SLUG_LENGTH,
  pageUrl,
  slugify,
} from "@hub/shared/handbook/paths";
import { parseMarkdown } from "../pages/analyze";
import { destinationRange, linkTarget } from "../git/import";

/*
 * How a Notion export ("Markdown & CSV", with subpages) becomes pages of a
 * space (docs/handbook.md, "Moving pages in from Notion"). Pure functions:
 * the import (`import.ts`) hands in the files of the export and the
 * addresses of the uploads it made, and gets back the pages to propose.
 *
 * - Every `.md` file is a page; its subpages are in the folder next to it
 *   with the same name (with or without Notion's ID). Every database (`.csv`,
 *   `_all.csv` preferred) is a page with its rows as a table; the rows' pages
 *   are below it.
 * - One top page (the usual export of one page) becomes `home`, its subpages
 *   the space's top-level pages. Paths follow the titles.
 * - The title comes from the first `# ` heading, else the file name; the
 *   heading leaves the text. Properties of a database row become a table.
 * - Links to pages and databases of the export lead to their pages in the
 *   Hub, also Notion addresses with their ID; links to other files of the
 *   export lead to their uploads. Notion's callouts (`<aside>`) become
 *   callouts.
 */

/** A file of the export: its path inside the zip and its bytes. */
export type ExportEntry = { path: string; data: Uint8Array };

/** A page to propose. */
export type ImportedPage = {
  path: string;
  title: string;
  /** The page file (frontmatter and text). */
  markdown: string;
  /** Its file in the export. */
  source: string;
};

/** What the import left out or could not carry over, for the change set's description. */
export type ImportNote = { source: string; reason: string };

export type Conversion = {
  /** Parents before their pages. */
  pages: ImportedPage[];
  skipped: ImportNote[];
  /** Links the pages keep as they were: to Notion pages outside the export, or to files not in it. */
  unresolved: ImportNote[];
  /** Pages with HTML left in their text, which the Handbook shows as text. */
  html: string[];
};

const PAGE_FILE = /\.md$/i;
const DATABASE_FILE = /\.csv$/i;
const ALL_ROWS = /_all\.csv$/i;
const NOTION_ID = /\s([0-9a-f]{32})$/i;
const NOTION_URL = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:notion\.so|notion\.site|notion\.com)\//i;
const ID_IN_URL =
  /([0-9a-f]{32})(?![0-9a-f])|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i;

/** The top page of a one-page export (the space stands for the page itself). */
export const TOP_PAGE = "home";

type Node = {
  kind: "page" | "database";
  /** The `.md` or `.csv` file (for databases, the `_all.csv` file when there is one). */
  source: string;
  id: string | null;
  title: string;
  /** Where its subpages are: the folder next to it with its name. */
  folders: string[];
  children: Node[];
  path?: string;
};

function hidden(path: string) {
  return path.split("/").some((segment) => segment.startsWith(".") || segment === "__MACOSX");
}

/** "Budget 2a3b…" → { name: "Budget", id: "2a3b…" }: a file or folder name without its extension. */
function splitName(stem: string): { name: string; id: string | null } {
  const match = NOTION_ID.exec(stem);
  return match
    ? { name: stem.slice(0, match.index).trim(), id: match[1]!.toLowerCase() }
    : { name: stem, id: null };
}

function stemOf(path: string): string {
  return posix.basename(path).replace(/\.[^.]+$/, "");
}

const decoder = new TextDecoder("utf-8", { fatal: true });

function textOf(data: Uint8Array): string | null {
  try {
    return normalizeNewlines(decoder.decode(data)).replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
}

/** The first `# ` heading of a Notion page: its title (Notion writes it on the first line). */
function headingTitle(text: string): string | null {
  const first = text.split("\n").find((line) => line.trim() !== "");
  const match = first ? /^#\s+(.+?)\s*#*\s*$/.exec(first) : null;
  return match ? match[1]!.trim() : null;
}

/** The export without wrapping folders: Notion puts everything in one folder in some zips. */
function unwrap(entries: ExportEntry[]): ExportEntry[] {
  let current = entries.filter((entry) => !entry.path.endsWith("/") && !hidden(entry.path));
  for (;;) {
    const tops = new Set(current.map((entry) => entry.path.split("/")[0]));
    const onlyFolder = tops.size === 1 && current.every((entry) => entry.path.includes("/"));
    if (!onlyFolder) return current;
    const [top] = tops;
    // A page next to the folder would claim it; with nothing next to it, the folder only wraps.
    current = current.map((entry) => ({ ...entry, path: entry.path.slice(top!.length + 1) }));
  }
}

/** Reads a CSV file (RFC 4180, as Notion writes it): rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"' && cell === "") quoted = true;
    else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += character;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

/** A table cell: one line, pipes escaped. */
function cell(text: string): string {
  return text
    .replace(/\s*\n\s*/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function table(header: string[], rows: string[][]): string {
  const width = header.length;
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, index) => cells[index] ?? "").join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

/** Reads the export: its pages and databases as a tree, and the other files by path. */
function readTree(entries: ExportEntry[]) {
  const files = new Map(entries.map((entry) => [entry.path, entry.data]));
  const nodes: Node[] = [];
  const skipped: ImportNote[] = [];
  const texts = new Map<string, string>();
  for (const entry of entries) {
    if (!PAGE_FILE.test(entry.path)) continue;
    const text = textOf(entry.data);
    if (text === null) {
      skipped.push({ source: entry.path, reason: "Not UTF-8 text" });
      continue;
    }
    texts.set(entry.path, text);
    const stem = stemOf(entry.path);
    const { name, id } = splitName(stem);
    const folder = posix.dirname(entry.path);
    const prefix = folder === "." ? "" : `${folder}/`;
    nodes.push({
      kind: "page",
      source: entry.path,
      id,
      title: headingTitle(text) ?? (name || "Untitled"),
      folders: [...new Set([`${prefix}${stem}`, `${prefix}${name}`])],
      children: [],
    });
  }
  const databases = entries.filter((entry) => DATABASE_FILE.test(entry.path));
  const paths = new Set(databases.map((entry) => entry.path));
  for (const entry of databases) {
    // `X.csv` holds the default view, `X_all.csv` every row: one database, read from `_all`.
    if (!ALL_ROWS.test(entry.path) && paths.has(entry.path.replace(/\.csv$/i, "_all.csv"))) continue;
    const stem = stemOf(entry.path).replace(/_all$/i, "");
    const { name, id } = splitName(stem);
    const folder = posix.dirname(entry.path);
    const prefix = folder === "." ? "" : `${folder}/`;
    nodes.push({
      kind: "database",
      source: entry.path,
      id,
      title: name || "Untitled",
      folders: [...new Set([`${prefix}${stem}`, `${prefix}${name}`])],
      children: [],
    });
  }

  // Which node a folder belongs to: the exact name with the ID wins over the name alone.
  const owners = new Map<string, Node>();
  for (const node of nodes) {
    const exact = node.folders[0]!;
    if (!owners.has(exact) || splitName(posix.basename(exact)).id) owners.set(exact, node);
  }
  for (const node of nodes) {
    for (const folder of node.folders.slice(1)) if (!owners.has(folder)) owners.set(folder, node);
  }
  const roots: Node[] = [];
  const nodeOf = new Map<string, Node>();
  for (const node of nodes) {
    nodeOf.set(node.source, node);
    if (node.kind === "database") {
      nodeOf.set(node.source.replace(/_all\.csv$/i, ".csv"), node);
      nodeOf.set(node.source.replace(/(?<!_all)\.csv$/i, "_all.csv"), node);
    }
    const parent = owners.get(posix.dirname(node.source));
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  for (const node of nodes) node.children.sort(bySource);
  roots.sort(bySource);
  return { files, roots, nodeOf, byId: idsOf(nodes), texts, skipped };
}

function bySource(a: Node, b: Node) {
  return a.source < b.source ? -1 : a.source > b.source ? 1 : 0;
}

function idsOf(nodes: Node[]) {
  const byId = new Map<string, Node>();
  for (const node of nodes) if (node.id && !byId.has(node.id)) byId.set(node.id, node);
  return byId;
}

/** Page paths from titles; one top page becomes `home`. Too deep or long: skipped with what is below. */
function assignPaths(roots: Node[], skipped: ImportNote[]) {
  const place = (nodes: Node[], parent: string | null, taken: Set<string>) => {
    for (const node of nodes) {
      const base = slugify(node.title);
      let slug = base;
      for (let count = 2; taken.has(slug); count += 1) {
        const suffix = `-${count}`;
        slug = `${base.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
      }
      taken.add(slug);
      const path = parent === null ? slug : `${parent}/${slug}`;
      if (path.split("/").length > MAX_PATH_DEPTH || path.length > MAX_PATH_LENGTH) {
        skipped.push({
          source: node.source,
          reason:
            path.length > MAX_PATH_LENGTH
              ? `Its address would be longer than ${MAX_PATH_LENGTH} characters (with the pages below it)`
              : `Nested more than ${MAX_PATH_DEPTH} levels deep (with the pages below it)`,
        });
        continue;
      }
      node.path = path;
      place(node.children, path, new Set());
    }
  };
  if (roots.length === 1 && roots[0]!.kind === "page") {
    const top = roots[0]!;
    top.path = TOP_PAGE;
    place(top.children, null, new Set([TOP_PAGE]));
  } else {
    place(roots, null, new Set());
  }
}

/** Notion's callouts, `<aside>` blocks, as callouts of the Handbook. */
export function convertCallouts(text: string): string {
  return text.replace(/^<aside>[ \t]*\n([\s\S]*?)\n?<\/aside>[ \t]*$/gm, (_, inner: string) => {
    const lines = inner
      .replace(/^<img\b[^>]*\/?>\s*/i, "")
      .trim()
      .split("\n");
    const first = lines[0] ?? "";
    const kind = /^(?:⚠️|⚠|🚨|❗|❗️|‼️)/u.test(first)
      ? "WARNING"
      : /^(?:💡|✨|👉)/u.test(first)
        ? "TIP"
        : /^(?:❌|⛔|🚫|🛑)/u.test(first)
          ? "CAUTION"
          : /^(?:📌|❕|☝️)/u.test(first)
            ? "IMPORTANT"
            : "NOTE";
    return [`> [!${kind}]`, ...lines.map((line) => (line.trim() === "" ? ">" : `> ${line}`))].join("\n");
  });
}

/** `<br>` (Notion's line breaks): a space in table rows, a new line elsewhere; code stays. */
function convertBreaks(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
      if (fenced || !/<br\s*\/?>/i.test(line)) return line;
      return /^\s*\|/.test(line)
        ? line.replace(/\s*<br\s*\/?>\s*/gi, " ")
        : line.replace(/<br\s*\/?>/gi, "\n");
    })
    .join("\n");
}

/** The text below the title, and a database row's properties (`Key: value` lines) as a table. */
function bodyOf(text: string, columns: string[] | null): string {
  const lines = text.split("\n");
  let start = lines.findIndex((line) => line.trim() !== "");
  if (start !== -1 && /^#\s/.test(lines[start]!)) start += 1;
  else start = 0;
  let rest = lines.slice(start);
  if (columns) {
    const keys = new Set(columns.map((column) => column.trim()));
    let index = 0;
    while (index < rest.length && rest[index]!.trim() === "") index += 1;
    const properties: string[][] = [];
    for (; index < rest.length; index += 1) {
      const match = /^([^:\n]{1,100}):\s?(.*)$/.exec(rest[index]!);
      if (!match || !keys.has(match[1]!.trim())) break;
      properties.push([cell(match[1]!), cell(match[2]!)]);
    }
    if (properties.length > 0) {
      const after = rest.slice(index);
      rest = [
        table(["Property", "Value"], properties),
        ...(after[0]?.trim() === "" ? after : ["", ...after]),
      ];
    }
  }
  return convertBreaks(convertCallouts(rest.join("\n")));
}

type LinkContext = {
  source: string;
  space: string;
  nodeOf: Map<string, Node>;
  byId: Map<string, Node>;
  files: Map<string, Uint8Array>;
  fileUrls: ReadonlyMap<string, string>;
};

function notionTarget(url: string, byId: Map<string, Node>): Node | null {
  if (!NOTION_URL.test(url)) return null;
  // The page's ID is the last one before `#` (which names a block on the page).
  const address = url.split("#")[0]!;
  const ids = [...address.matchAll(ID_IN_URL)].map((match) => (match[1] ?? match[2]!).replace(/-/g, ""));
  for (const id of ids.reverse()) {
    const node = byId.get(id.toLowerCase());
    if (node) return node;
  }
  return null;
}

/**
 * Links of a page's text, rewritten: to pages and databases of the export,
 * to uploads, and Notion addresses of pages in the export. Code stays.
 */
function rewriteLinks(body: string, context: LinkContext, unresolved: ImportNote[]): string {
  const tree = parseMarkdown(body);
  const edits: { start: number; end: number; text: string }[] = [];
  visit(tree, (node) => {
    if (node.type !== "link" && node.type !== "image" && node.type !== "definition") return;
    const target = node as Link | Image | Definition;
    let replacement: string | null = null;
    const relative = linkTarget(target.url, context.source);
    if (relative) {
      const page = context.nodeOf.get(relative.path);
      if (page?.path) replacement = `${pageUrl(context.space, page.path)}${relative.hash}`;
      else if (context.fileUrls.has(relative.path)) replacement = context.fileUrls.get(relative.path)!;
      else if (!page && !context.files.has(relative.path))
        unresolved.push({
          source: context.source,
          reason: `A file that is not in the export: ${relative.path}`,
        });
    } else {
      const page = notionTarget(target.url, context.byId);
      if (page?.path) replacement = pageUrl(context.space, page.path);
      else if (!page && NOTION_URL.test(target.url))
        unresolved.push({
          source: context.source,
          reason: `A Notion page outside the export: ${target.url}`,
        });
    }
    if (replacement === null) return;
    const range = destinationRange(body, target);
    if (range) edits.push({ start: range[0], end: range[1], text: replacement });
  });
  let result = body;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** A database's page: its rows as a table, each row's title linked to its page. */
function databaseBody(node: Node, text: string, space: string): { body: string; columns: string[] } {
  const [header = [], ...rows] = parseCsv(text);
  const pages = new Map<string, Node[]>();
  for (const child of node.children) pages.set(child.title, [...(pages.get(child.title) ?? []), child]);
  const lines = rows.map((row) => {
    const cells = row.map(cell);
    const title = row[0]?.trim() ?? "";
    const page = pages.get(title)?.shift();
    if (page?.path) cells[0] = `[${cells[0] || "Untitled"}](${pageUrl(space, page.path)})`;
    return cells;
  });
  const body = header.length > 0 ? table(header.map(cell), lines) : "";
  return { body, columns: header };
}

/** The other files of the export that pages link to (images and attachments): they become uploads. */
export function linkedFiles(entries: ExportEntry[]): string[] {
  const { files, texts } = readTree(unwrap(entries));
  const linked = new Set<string>();
  for (const [source, text] of texts) {
    visit(parseMarkdown(text), (node) => {
      if (node.type !== "link" && node.type !== "image" && node.type !== "definition") return;
      const target = linkTarget((node as Link).url, source);
      if (
        target &&
        files.has(target.path) &&
        !PAGE_FILE.test(target.path) &&
        !DATABASE_FILE.test(target.path)
      )
        linked.add(target.path);
    });
  }
  return [...linked].sort();
}

/** The export's files by their path, as `linkedFiles` and the conversion name them. */
export function exportFiles(entries: ExportEntry[]): Map<string, Uint8Array> {
  return new Map(unwrap(entries).map((entry) => [entry.path, entry.data]));
}

/**
 * Converts a Notion export into page files for a space. `fileUrls` are the
 * uploads of the files `linkedFiles` named (by their path in the export).
 */
export function convertNotionExport(
  entries: ExportEntry[],
  options: { space: string; schema: SpaceSchema; fileUrls: ReadonlyMap<string, string> },
): Conversion {
  const { files, roots, nodeOf, byId, texts, skipped } = readTree(unwrap(entries));
  assignPaths(roots, skipped);
  const unresolved: ImportNote[] = [];
  const html: string[] = [];
  const pages: ImportedPage[] = [];
  const context = { space: options.space, nodeOf, byId, files, fileUrls: options.fileUrls };

  const convert = (node: Node, columns: string[] | null) => {
    if (!node.path) return;
    let body: string;
    let childColumns: string[] | null = null;
    if (node.kind === "database") {
      const text = textOf(files.get(node.source)!);
      if (text === null) {
        skipped.push({ source: node.source, reason: "Not UTF-8 text" });
        body = "";
      } else {
        const database = databaseBody(node, text, options.space);
        body = database.body;
        childColumns = database.columns;
      }
    } else {
      body = rewriteLinks(
        bodyOf(texts.get(node.source)!, columns),
        { ...context, source: node.source },
        unresolved,
      );
    }
    const title = node.title.length > 200 ? node.title.slice(0, 200).trimEnd() : node.title;
    const markdown = newPageFile({ title, body }, options.schema);
    const parsed = parsePageFile(markdown, options.schema);
    if (markdown.length > MAX_PAGE_CHARACTERS) {
      skipped.push({ source: node.source, reason: `Longer than ${MAX_PAGE_CHARACTERS} characters` });
    } else if (!parsed.ok) {
      skipped.push({
        source: node.source,
        reason: Object.values(parsed.errors)[0] ?? "The Handbook refuses it",
      });
    } else {
      pages.push({ path: node.path, title, markdown, source: node.source });
      if (HTML_TAG.test(stripCode(body))) html.push(node.source);
    }
    for (const child of node.children) convert(child, childColumns);
  };
  for (const root of roots) convert(root, null);

  // A page that could not be imported leaves the pages below it without a parent.
  const present = new Set(pages.map((page) => page.path));
  const kept = pages.filter((page) => {
    const segments = page.path.split("/");
    for (let depth = 1; depth < segments.length; depth += 1) {
      if (!present.has(segments.slice(0, depth).join("/"))) {
        skipped.push({ source: page.source, reason: "A page above it could not be imported" });
        present.delete(page.path);
        return false;
      }
    }
    return true;
  });
  return { pages: kept, skipped, unresolved, html };
}

/** Text outside code blocks and code spans, to look for HTML. */
function stripCode(body: string): string {
  return body.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");
}
