import { posix } from "node:path";
import type { Definition, Image, Link } from "mdast";
import { toString } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import { MAX_GIT_SKIPPED, type GitRule, type GitSkipped } from "@hub/shared/api/handbook/git";
import { markdownProblem } from "@hub/shared/handbook/markdown";
import {
  BUILT_IN_KEYS,
  MAX_PAGE_CHARACTERS,
  PAGE_STATUSES,
  canonicalPageFile,
  newPageFile,
  normalizeNewlines,
  readFrontmatterValues,
  splitFrontmatter,
  withFrontmatter,
  type SpaceSchema,
} from "@hub/shared/handbook/page";
import {
  MAX_PATH_DEPTH,
  MAX_PATH_LENGTH,
  ancestorPaths,
  pageUrl,
  pathProblem,
  slugify,
} from "@hub/shared/handbook/paths";
import { parseMarkdown } from "../pages/analyze";
import type { GitFileState } from "../schema";

/*
 * How a repository becomes the pages of a space (docs/handbook.md, "Spaces
 * from GitHub"). Pure functions: the sync (`sync.ts`) hands in the tree,
 * the state of the last sync and the files it downloaded, and gets back the
 * pages to write, or the files it still has to download.
 *
 * - Markdown files (`.md`, `.markdown`) below the directory are pages;
 *   hidden files and folders (starting with ".") are left out. A folder's
 *   `index.md` or `README.md` is the folder's page; the top one is the page
 *   `home` (`index` would read as the space itself in links). Each segment of the path becomes a slug.
 * - A file is a page when its frontmatter matches an include rule (or there
 *   are none) and no exclude rule.
 * - Only the Handbook's built-in properties of the frontmatter stay, and
 *   only valid values. The title comes from the frontmatter, else the first
 *   `# ` heading, else the file name.
 * - The body stays as it is, except for relative links: to Markdown files
 *   that are pages they lead to the page in the Hub, to everything else in
 *   the repository they lead to GitHub. Images (PNG, JPEG, GIF, WebP, SVG)
 *   load through the Hub (`repositoryImageUrl`), so readers of the space see
 *   them also when the repository is private; other images load from GitHub.
 * - Folders without a page of their own get an empty page with the folder's
 *   name, so every page has its parent.
 */

/** An entry of the repository's tree (GitHub's `git/trees` with `recursive=1`). */
export type TreeEntry = {
  path: string;
  type: "blob" | "tree" | "commit";
  mode: string;
  sha: string;
  size?: number;
};

const MARKDOWN = /\.(?:md|markdown)$/i;
const FOLDER_PAGE = /^(?:index|readme)\.(?:md|markdown)$/i;
const SYMLINK_MODE = "120000";
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Why a file cannot be a page: in English, and as a code with what it names (`GitSkipped`). */
export type Problem = Omit<GitSkipped, "file">;

/** The top index.md or README.md becomes this page (the Handbook has no start page of its own). */
export const TOP_PAGE = "home";

/**
 * Images the Hub serves from a space's repository, by extension, with the
 * content type it sends: the types uploads show inline, and SVG (sent as a
 * download, which an `<img>` still shows but a tab never runs).
 */
export const REPOSITORY_IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** The content type of an image the Hub serves from a repository; null for other files. */
export function repositoryImageType(path: string): string | null {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return extension && Object.hasOwn(REPOSITORY_IMAGE_TYPES, extension)
    ? REPOSITORY_IMAGE_TYPES[extension]!
    : null;
}

/** The path of a file relative to the directory; null when it is not below it. */
export function relativeTo(directory: string, path: string): string | null {
  if (directory === "") return path;
  return path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : null;
}

/** The Markdown files of the tree that may become pages: below the directory, not hidden, no links. */
export function markdownFiles(tree: TreeEntry[], directory: string): TreeEntry[] {
  return tree
    .filter((entry) => {
      if (entry.type !== "blob" || entry.mode === SYMLINK_MODE || !MARKDOWN.test(entry.path)) return false;
      const relative = relativeTo(directory, entry.path);
      return relative !== null && !relative.split("/").some((segment) => segment.startsWith("."));
    })
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const withoutExtension = (name: string) => name.replace(MARKDOWN, "");

/** "getting_started" → "Getting started": a title from a file or folder name. */
export function titleFromName(name: string): string {
  const text = withoutExtension(name).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Page";
}

export type PagePath = {
  path: string;
  /** The names of the folders above the page, by their page path: titles of folder pages. */
  folders: [string, string][];
  /** A title when the file has none: its file name, or its folder's name for index.md and README.md. */
  fallbackTitle: string;
};

/**
 * The page path of a Markdown file: its path below the directory, each
 * segment as a slug, without the extension; index.md and README.md are their
 * folder's page, the top one is `home`. A problem when the path cannot be
 * a page path (too deep, too long).
 */
export function pagePathOf(
  file: string,
  directory: string,
  repositoryName: string,
): PagePath | { problem: Problem } {
  const relative = relativeTo(directory, file) ?? file;
  const segments = relative.split("/");
  const name = segments.pop()!;
  const isFolderPage = FOLDER_PAGE.test(name);
  const slugs = segments.map((segment) => slugify(segment));
  const folders: [string, string][] = segments.map((segment, index) => [
    slugs.slice(0, index + 1).join("/"),
    titleFromName(segment),
  ]);
  let path: string;
  let fallbackTitle: string;
  if (isFolderPage && segments.length === 0) {
    path = TOP_PAGE;
    fallbackTitle = titleFromName(directory ? posix.basename(directory) : repositoryName);
  } else if (isFolderPage) {
    path = slugs.join("/");
    fallbackTitle = titleFromName(segments.at(-1)!);
    folders.pop();
  } else {
    path = [...slugs, slugify(withoutExtension(name))].join("/");
    fallbackTitle = titleFromName(name);
  }
  const limit = (code: string, limit: number, reason: string) => ({
    problem: { reason, code, details: { limit } },
  });
  if (path.split("/").length > MAX_PATH_DEPTH)
    return limit("too_deep", MAX_PATH_DEPTH, `Nested more than ${MAX_PATH_DEPTH} levels deep`);
  if (path.length > MAX_PATH_LENGTH)
    return limit(
      "path_too_long",
      MAX_PATH_LENGTH,
      `Its page path would be longer than ${MAX_PATH_LENGTH} characters`,
    );
  const problem = pathProblem(path);
  return problem ? { problem: { reason: problem, code: "path_invalid" } } : { path, folders, fallbackTitle };
}

/** The frontmatter values and body of a file; a problem when the frontmatter is not valid YAML. */
export function readFile(
  text: string,
): { values: Record<string, unknown>; body: string } | { problem: Problem } {
  const parts = splitFrontmatter(text);
  if (!parts) return { values: {}, body: normalizeNewlines(text).replace(/^\uFEFF/, "") };
  const read = readFrontmatterValues(parts.yaml);
  if ("error" in read) return { problem: { reason: read.error, code: "frontmatter_invalid" } };
  return { values: read.values, body: parts.body };
}

/** The value at a key: the key itself, else a dotted path into nested values (agent.can_answer). */
export function valueAt(values: Record<string, unknown>, key: string): unknown {
  if (Object.hasOwn(values, key)) return values[key];
  let current: unknown = values;
  for (const part of key.split(".")) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    if (!Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function asText(value: unknown): string | null {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** The rule matches: the value at its key, or an item of the list there, equals one of its values as text. */
export function ruleMatches(values: Record<string, unknown>, rule: GitRule): boolean {
  const value = valueAt(values, rule.key);
  const items = Array.isArray(value) ? value : [value];
  return items.some((item) => {
    const text = asText(item);
    return text !== null && rule.values.some((wanted) => wanted.trim() === text);
  });
}

/** A file is a page when it matches an include rule (or there are none) and no exclude rule. */
export function passesFilters(
  values: Record<string, unknown>,
  filters: { include: GitRule[]; exclude: GitRule[] },
): boolean {
  if (filters.include.length > 0 && !filters.include.some((rule) => ruleMatches(values, rule))) return false;
  return !filters.exclude.some((rule) => ruleMatches(values, rule));
}

/** The text of the first top-level heading (`# Title`), if any. */
export function firstHeading(body: string): string | null {
  for (const node of parseMarkdown(body).children) {
    if (node.type === "heading" && node.depth === 1)
      return toString(node).replace(/\s+/g, " ").trim() || null;
  }
  return null;
}

/**
 * A page file from a repository file: its built-in properties with valid
 * values (everything else is dropped), a title, and the body. A problem when
 * the Handbook refuses it even so (too long, Markdown it cannot show).
 */
export function pageFileOf(
  input: { values: Record<string, unknown>; body: string; fallbackTitle: string },
  schema: SpaceSchema,
): { markdown: string } | { problem: Problem } {
  const kept: Record<string, unknown> = {};
  for (const key of BUILT_IN_KEYS) {
    if (key !== "type" && Object.hasOwn(input.values, key)) kept[key] = input.values[key];
  }
  const status = asText(kept.status);
  if (status === null || !(PAGE_STATUSES as readonly string[]).includes(status)) delete kept.status;
  const title = asText(kept.title) || firstHeading(input.body) || input.fallbackTitle;
  kept.title = title.length > 200 ? title.slice(0, 200).trimEnd() : title;
  // A body that starts with `---` lines must not be read as frontmatter: give it an empty one first.
  const file = (values: Record<string, unknown>) => withFrontmatter(`---\n---\n${input.body}`, values);
  for (let attempt = 0; attempt <= BUILT_IN_KEYS.length; attempt += 1) {
    const result = canonicalPageFile(file(kept), schema);
    if (result.ok) return { markdown: result.markdown };
    const refused = Object.keys(result.errors).flatMap((key) =>
      key.startsWith("properties.") && key !== "properties.title" ? [key.slice("properties.".length)] : [],
    );
    if (refused.length === 0 || refused.every((key) => !Object.hasOwn(kept, key))) {
      const message = result.errors.markdown ?? Object.values(result.errors)[0] ?? "The Handbook refuses it";
      return { problem: { reason: message, code: "text_refused" } };
    }
    for (const key of refused) delete kept[key];
  }
  return { problem: { reason: "The Handbook refuses its properties", code: "text_refused" } };
}

/** The page of a folder without its own index.md or README.md: its name and nothing else. */
export function folderPageFile(title: string, schema: SpaceSchema): string {
  return newPageFile({ title }, schema);
}

/** Where the links of a file lead (`rewriteLinks`). */
export type LinkContext = {
  /** The repository path of the file with the links. */
  file: string;
  space: string;
  /** GitHub's address (https://github.com), owner/name and the branch, for links to GitHub. */
  webUrl: string;
  repository: string;
  branch: string;
  /** The page path of each repository file or folder that is a page. */
  pageOf: (path: string) => string | null;
  /** Folders of the repository (GitHub shows them as `tree`). */
  isFolder: (path: string) => boolean;
};

type Target = { path: string; query: string; hash: string };

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Spaces, parentheses and angle brackets percent-encoded: they would end the rewritten link. */
const unbroken = (part: string) =>
  part.replace(/[\s()<>]/g, (character) =>
    encodeURIComponent(character).replace("(", "%28").replace(")", "%29"),
  );

/** The repository path a relative link points to, from the file it is in; null for other links. */
export function linkTarget(url: string, from: string): Target | null {
  const text = url.trim();
  if (!text || text.startsWith("#") || text.startsWith("/") || SCHEME.test(text)) return null;
  const hashIndex = text.indexOf("#");
  const hash = hashIndex === -1 ? "" : unbroken(text.slice(hashIndex));
  let rest = hashIndex === -1 ? text : text.slice(0, hashIndex);
  const queryIndex = rest.indexOf("?");
  const query = queryIndex === -1 ? "" : unbroken(rest.slice(queryIndex));
  if (queryIndex !== -1) rest = rest.slice(0, queryIndex);
  if (!rest) return null;
  const resolved = posix.normalize(posix.join(posix.dirname(from), decode(rest))).replace(/\/+$/, "");
  if (resolved === ".." || resolved.startsWith("../")) return null;
  return { path: resolved === "." || resolved === "" ? "" : resolved, query, hash };
}

/** A path for a URL: each segment percent-encoded, parentheses too (they end a Markdown link). */
export const encodePath = (path: string) =>
  path
    .split("/")
    .map((segment) => encodeURIComponent(segment).replace(/\(/g, "%28").replace(/\)/g, "%29"))
    .join("/");

/** Where the Hub serves an image of a space's repository (`routes/files.ts`), for the space's readers. */
export function repositoryImageUrl(space: string, path: string): string {
  return `/api/v1/handbook/spaces/${space}/git/raw/${encodePath(path)}`;
}

/** Where a link leads; `image` when it is an image the Hub serves from the repository. */
function targetUrl(target: Target, image: boolean, context: LinkContext): { url: string; image?: string } {
  const page = context.pageOf(target.path);
  if (page !== null) return { url: `${pageUrl(context.space, page)}${target.hash}` };
  const base = `${context.webUrl}/${context.repository}`;
  if (target.path === "") return { url: `${base}/tree/${encodePath(context.branch)}${target.hash}` };
  const folder = context.isFolder(target.path);
  if (image && !folder && repositoryImageType(target.path)) {
    return { url: `${repositoryImageUrl(context.space, target.path)}${target.hash}`, image: target.path };
  }
  const kind = folder ? "tree" : image ? "raw" : "blob";
  return {
    url: `${base}/${kind}/${encodePath(context.branch)}/${encodePath(target.path)}${target.query}${target.hash}`,
  };
}

/**
 * Where the destination of a link, image or definition is in the source:
 * after its `](` (inline) or `]:` (definition), as written (`url` or
 * `<url>`). Null when it is written differently from its URL (escapes,
 * entities): such a link stays as it is.
 */
export function destinationRange(source: string, node: Link | Image | Definition): [number, number] | null {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined || !node.url) return null;
  const slice = source.slice(start, end);
  const marker = node.type === "definition" ? "]:" : "](";
  const positions: number[] = [];
  for (let index = slice.indexOf(marker); index !== -1; index = slice.indexOf(marker, index + 1)) {
    positions.push(index);
  }
  // Inline links end with their destination (an image in the text comes before it); definitions start with it.
  if (node.type !== "definition") positions.reverse();
  for (const position of positions) {
    let index = position + 2;
    while (index < slice.length && /\s/.test(slice[index]!)) index += 1;
    if (slice.startsWith(`<${node.url}>`, index)) return [start + index, start + index + node.url.length + 2];
    if (slice.startsWith(node.url, index)) return [start + index, start + index + node.url.length];
  }
  return null;
}

/**
 * Relative links of a body, rewritten: to pages in the Hub, to images the
 * Hub serves, or to the repository on GitHub. Code, absolute links and
 * anchors stay. Also returns the repository paths the links point to, and
 * the images the Hub serves for this page.
 */
export function rewriteLinks(
  body: string,
  context: LinkContext,
): { body: string; targets: string[]; images: string[] } {
  const tree = parseMarkdown(body);
  const images = new Set<string>();
  visit(tree, "imageReference", (node) => {
    images.add(node.identifier);
  });
  const edits: { start: number; end: number; text: string }[] = [];
  const targets = new Set<string>();
  const served = new Set<string>();
  visit(tree, (node) => {
    if (node.type !== "link" && node.type !== "image" && node.type !== "definition") return;
    const target = linkTarget(node.url, context.file);
    if (!target) return;
    targets.add(target.path);
    const image = node.type === "image" || (node.type === "definition" && images.has(node.identifier));
    const range = destinationRange(body, node);
    if (!range) return;
    const destination = targetUrl(target, image, context);
    edits.push({ start: range[0], end: range[1], text: destination.url });
    if (destination.image) served.add(destination.image);
  });
  let result = body;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return { body: result, targets: [...targets].sort(), images: [...served].sort() };
}

/**
 * The version of the import: what a file becomes as a page (its Markdown,
 * links, images, why it is skipped). Raise it with every such change: the
 * next sync of each space reads all its files again, also for the same
 * commit, without a migration that asks for it.
 */
export const IMPORT_VERSION = 1;

/**
 * What a sync starts from. A space the current import synced: its file
 * states, and nothing to do for the same commit (`upToDate`). A space an
 * older import synced (or none yet): no file states, so every file is read
 * again.
 */
export function lastImport(
  source: {
    commit: string | null;
    importVersion: number;
    files: Record<string, GitFileState>;
    skipped: GitSkipped[];
  },
  commit: string,
): { upToDate: boolean; previous: Record<string, GitFileState>; previousSkipped: GitSkipped[] } {
  if (source.importVersion !== IMPORT_VERSION) return { upToDate: false, previous: {}, previousSkipped: [] };
  return { upToDate: source.commit === commit, previous: source.files, previousSkipped: source.skipped };
}

export type ImportInput = {
  space: string;
  /** Where people open the repository (https://github.com). */
  webUrl: string;
  repository: string;
  branch: string;
  directory: string;
  include: GitRule[];
  exclude: GitRule[];
  tree: TreeEntry[];
  /** The files of the last sync, and what it skipped. */
  previous: Record<string, GitFileState>;
  previousSkipped: GitSkipped[];
  /** The page paths that are live in the space now. */
  livePaths: ReadonlySet<string>;
  /** The files downloaded so far, as text (null: not UTF-8 text). */
  contents: ReadonlyMap<string, string | null>;
  schema: SpaceSchema;
};

/** A page to write (`markdown`), or a page whose file did not change (`keep`). */
export type WantedPage = { markdown: string } | { keep: true };

export type ImportPlan = {
  /** Every page the space should have, by path. */
  pages: Map<string, WantedPage>;
  /** The new state of the repository's Markdown files. */
  files: Record<string, GitFileState>;
  skipped: GitSkipped[];
};

type Read = { values: Record<string, unknown>; body: string };

/** Each Markdown file as the import sees it. */
type Candidate = {
  entry: TreeEntry;
  previous: GitFileState | undefined;
  /** Read from a downloaded file; undefined when it was not downloaded. */
  read?: Read;
  /** Could be a page (filters passed, nothing wrong); `problem` says why not. */
  passing: boolean;
  problem?: Problem;
  page?: PagePath;
};

/** Page paths and the folder pages above them. */
function withAncestors(paths: Iterable<string>): Set<string> {
  const result = new Set<string>();
  for (const path of paths) {
    result.add(path);
    for (const ancestor of ancestorPaths(path)) result.add(ancestor);
  }
  return result;
}

/**
 * Plans an import. Files whose blob changed must be downloaded first; then
 * files that become pages without a change, and pages whose links lead to
 * files that became or stopped being pages. Returns the files still to
 * download (`need`), or the plan.
 */
export function planImport(input: ImportInput): { need: TreeEntry[] } | { plan: ImportPlan } {
  const repositoryName = input.repository.split("/")[1] ?? input.repository;
  const files = markdownFiles(input.tree, input.directory);
  const folders = new Set(input.tree.filter((entry) => entry.type === "tree").map((entry) => entry.path));
  // Files only: a symbolic link's blob stays the same when the file it points to changes.
  const blobs = new Map(
    input.tree.flatMap((entry) =>
      entry.type === "blob" && entry.mode !== SYMLINK_MODE ? [[entry.path, entry.sha] as const] : [],
    ),
  );
  const shown = (images: string[] | undefined) =>
    images?.length
      ? {
          images,
          imageBlobs: Object.fromEntries(
            images.flatMap((image) => (blobs.has(image) ? [[image, blobs.get(image)!]] : [])),
          ),
        }
      : {};
  const previousFolders = withAncestors(Object.keys(input.previous).map((path) => posix.dirname(path)));
  const changed = files.filter(
    (entry) =>
      entry.sha !== input.previous[entry.path]?.sha &&
      !input.contents.has(entry.path) &&
      (entry.size ?? 0) <= MAX_PAGE_CHARACTERS,
  );
  if (changed.length > 0) return { need: changed };

  // 1. Which files could be pages: changed ones by their content, unchanged ones as last time.
  const candidates: Candidate[] = files.map((entry) => {
    const previous = input.previous[entry.path];
    const unchanged = previous?.sha === entry.sha;
    if ((entry.size ?? 0) > MAX_PAGE_CHARACTERS) {
      const reason = `Larger than ${MAX_PAGE_CHARACTERS} characters`;
      const problem = { reason, code: "too_large", details: { limit: MAX_PAGE_CHARACTERS } };
      return { entry, previous, passing: false, problem };
    }
    const text = input.contents.get(entry.path);
    if (text === undefined) {
      return {
        entry,
        previous,
        passing: unchanged && (previous.path !== null || previous.collision === true),
      };
    }
    if (text === null)
      return { entry, previous, passing: false, problem: { reason: "Not UTF-8 text", code: "not_text" } };
    const read = readFile(text);
    if ("problem" in read) return { entry, previous, passing: false, problem: read.problem };
    if (!passesFilters(read.values, input)) return { entry, previous, read, passing: false };
    const problem = markdownProblem(read.body);
    if (problem)
      return { entry, previous, read, passing: false, problem: { reason: problem, code: "text_refused" } };
    return { entry, previous, read, passing: true };
  });

  // 2. Their page paths; two files with one path: the one that had it keeps it, else the first.
  const byPath = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    if (!candidate.passing) continue;
    const page = pagePathOf(candidate.entry.path, input.directory, repositoryName);
    if ("problem" in page) {
      candidate.passing = false;
      candidate.problem = page.problem;
      continue;
    }
    candidate.page = page;
    byPath.set(page.path, [...(byPath.get(page.path) ?? []), candidate]);
  }
  const winners = new Map<string, Candidate>();
  const losers = new Map<Candidate, Candidate>();
  for (const [path, group] of byPath) {
    const winner = group.find((candidate) => candidate.previous?.path === path) ?? group[0]!;
    winners.set(path, winner);
    for (const candidate of group) if (candidate !== winner) losers.set(candidate, winner);
  }

  // 3. Which page each file and folder is, before and now: links follow when that changes.
  const pagePaths = withAncestors(winners.keys());
  const previousPaths = withAncestors(
    Object.values(input.previous).flatMap((state) => (state.path === null ? [] : [state.path])),
  );
  const fileToPage = new Map([...winners].map(([path, candidate]) => [candidate.entry.path, path]));
  const folderPagePath = (folder: string): string | null => {
    const relative = folder === input.directory ? "" : relativeTo(input.directory, folder);
    if (relative === null) return null;
    if (relative === "") return TOP_PAGE;
    return relative
      .split("/")
      .map((segment) => slugify(segment))
      .join("/");
  };
  const pageNow = (path: string): string | null => {
    const page = fileToPage.get(path);
    if (page !== undefined) return page;
    if (path !== "" && !folders.has(path)) return null;
    const folderPage = folderPagePath(path);
    return folderPage !== null && pagePaths.has(folderPage) ? folderPage : null;
  };
  const pageBefore = (path: string): string | null => {
    const previous = input.previous[path];
    if (previous) return previous.path;
    if (path !== "" && !previousFolders.has(path)) return null;
    const folderPage = folderPagePath(path);
    return folderPage !== null && previousPaths.has(folderPage) ? folderPage : null;
  };

  // 4. Unchanged files that need their text again: new pages, missing pages, links that moved.
  const need: TreeEntry[] = [];
  for (const [path, candidate] of winners) {
    if (candidate.read || input.contents.has(candidate.entry.path)) continue;
    const linksMoved = (candidate.previous?.links ?? []).some(
      (target) => pageBefore(target) !== pageNow(target),
    );
    if (candidate.previous?.path !== path || !input.livePaths.has(path) || linksMoved)
      need.push(candidate.entry);
  }
  if (need.length > 0) return { need };

  // 5. The pages: rendered from downloaded files, kept from unchanged ones, and folder pages.
  const pages = new Map<string, WantedPage>();
  const state: Record<string, GitFileState> = {};
  const skipped: GitSkipped[] = [];
  for (const candidate of candidates) {
    const { entry } = candidate;
    const winner = losers.get(candidate);
    if (winner) {
      state[entry.path] = { sha: entry.sha, path: null, collision: true };
      skipped.push({
        file: entry.path,
        reason: `Another file has the same page path: ${winner.entry.path}`,
        code: "path_taken",
        details: { file: winner.entry.path },
      });
      continue;
    }
    if (!candidate.passing || !candidate.page) {
      state[entry.path] = { sha: entry.sha, path: null };
      if (candidate.problem) skipped.push({ file: entry.path, ...candidate.problem });
      else if (!candidate.read && candidate.previous?.sha === entry.sha) {
        // Skipped last time for a reason only its text shows: the reason stays.
        const before = input.previousSkipped.find((item) => item.file === entry.path);
        if (before) skipped.push(before);
      }
      continue;
    }
    const path = candidate.page.path;
    if (!candidate.read) {
      pages.set(path, { keep: true });
      state[entry.path] = {
        sha: entry.sha,
        path,
        ...(candidate.previous?.links?.length ? { links: candidate.previous.links } : {}),
        ...shown(candidate.previous?.images),
      };
      continue;
    }
    const linked = rewriteLinks(candidate.read.body, {
      file: entry.path,
      space: input.space,
      webUrl: input.webUrl,
      repository: input.repository,
      branch: input.branch,
      pageOf: pageNow,
      isFolder: (target) => folders.has(target),
    });
    const file = pageFileOf(
      { values: candidate.read.values, body: linked.body, fallbackTitle: candidate.page.fallbackTitle },
      input.schema,
    );
    if ("problem" in file) {
      state[entry.path] = { sha: entry.sha, path: null };
      skipped.push({ file: entry.path, ...file.problem });
      continue;
    }
    pages.set(path, { markdown: file.markdown });
    state[entry.path] = {
      sha: entry.sha,
      path,
      ...(linked.targets.length > 0 ? { links: linked.targets } : {}),
      ...shown(linked.images),
    };
  }
  const folderTitles = new Map<string, string>();
  for (const candidate of candidates) {
    for (const [path, title] of candidate.page?.folders ?? [])
      if (!folderTitles.has(path)) folderTitles.set(path, title);
  }
  for (const path of withAncestors(pages.keys())) {
    if (pages.has(path)) continue;
    const title = folderTitles.get(path) ?? titleFromName(path.split("/").at(-1)!);
    pages.set(path, { markdown: folderPageFile(title, input.schema) });
  }
  skipped.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { plan: { pages, files: state, skipped: skipped.slice(0, MAX_GIT_SKIPPED) } };
}
