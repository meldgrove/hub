import { createHash, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { jwtVerify } from "jose";
import { createUser as createHubUser } from "../../../test/helpers";
import { resetConfigForTests } from "../../../config";
import { enableModule } from "../../../core/modules";
import { getDb } from "../../../db/client";
import {
  connectApp,
  createTeam,
  createToken,
  createUser,
  request,
  resetDatabase,
  testApp,
} from "../../../test/handbook";
import { handbookKnowledge } from "../knowledge";
import { gitSources, pageLinks, pageRevisions, pages, spaces } from "../schema";
import { resetGitHubForTests } from "./github";
import { signatureOf } from "./hooks";
import { IMPORT_VERSION, type TreeEntry } from "./import";
import { syncGitSpaces } from "./sync";

vi.mock("../../../auth/resolve", () => import("../../../test/resolve-mock"));

/*
 * Spaces from GitHub against a fake GitHub (fetch is stubbed): it checks
 * the GitHub App's JWT with the public key of a key pair made here, hands
 * out an installation token and serves one repository's default branch.
 */

const API = "https://github.example.org/api/v3";
const WEB = "https://github.example.org";
const REPOSITORY = "example/handbook";
const APP_ID = "123456";
const SECRET = "webhook-secret-for-tests-0123456789";
const INSTALLATION_TOKEN = "ghs_installation-token-for-tests";
const READ_ONLY = "This space comes from GitHub; change its pages there";

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE_KEY = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const gitSha = (text: string) =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest("hex");

class FakeGitHub {
  installed = true;
  /** The repository's default branch. */
  branch = "main";
  /** GitHub cannot be reached. */
  down = false;
  /** GitHub breaks off while it sends a file of the contents API. */
  breakOff = false;
  /** GitHub sends files of the contents API without their size. */
  withoutLength = false;
  commit = "";
  /** Repository paths whose blobs the Hub downloaded, in order. */
  downloads: string[] = [];
  /** Every call, as "METHOD path". */
  calls: string[] = [];
  private tree = "";
  private trees = new Map<string, TreeEntry[]>();
  private blobs = new Map<string, { path: string; text: string }>();
  /** The files of each commit, for the contents API. */
  private commits = new Map<string, Record<string, string>>();
  private pushes = 0;

  /** A commit on the default branch with exactly these files. */
  push(files: Record<string, string>) {
    const entries: TreeEntry[] = [];
    const folders = new Set<string>();
    for (const [path, text] of Object.entries(files)) {
      const sha = gitSha(text);
      this.blobs.set(sha, { path, text });
      entries.push({ path, mode: "100644", type: "blob", sha, size: Buffer.byteLength(text) });
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i += 1) folders.add(parts.slice(0, i).join("/"));
    }
    for (const folder of folders) {
      entries.push({ path: folder, mode: "040000", type: "tree", sha: gitSha(`tree ${folder}`) });
    }
    entries.sort((a, b) => a.path.localeCompare(b.path));
    this.pushes += 1;
    this.tree = createHash("sha1").update(JSON.stringify(entries)).digest("hex");
    this.trees.set(this.tree, entries);
    this.commit = createHash("sha1").update(`commit ${this.tree} ${this.pushes}`).digest("hex");
    this.commits.set(this.commit, { ...files });
  }

  private async appAuthorized(headers: Headers) {
    const token = headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    try {
      const { payload } = await jwtVerify(token, keys.publicKey, { issuer: APP_ID, algorithms: ["RS256"] });
      return payload.exp! - payload.iat! <= 600;
    } catch {
      return false;
    }
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!url.href.startsWith(`${API}/`)) throw new Error(`Unexpected request to ${url.origin}`);
    const method = init?.method ?? "GET";
    const path = url.pathname.slice(new URL(API).pathname.length);
    this.calls.push(`${method} ${path}`);
    if (this.down) throw new TypeError("fetch failed");
    const headers = new Headers(init?.headers);
    const contents = path.match(/^\/repos\/example\/handbook\/contents\/(.+)$/);
    if (
      headers.get("accept") !==
        (contents ? "application/vnd.github.raw+json" : "application/vnd.github+json") ||
      headers.get("x-github-api-version") !== "2022-11-28" ||
      headers.get("user-agent") !== "meldgrove-hub"
    ) {
      return Response.json({ message: "Bad headers" }, { status: 400 });
    }
    const json = (body: unknown, status = 200) => Response.json(body, { status });

    if (path === `/repos/${REPOSITORY}/installation`) {
      if (!(await this.appAuthorized(headers))) return json({ message: "Bad credentials" }, 401);
      return this.installed ? json({ id: 42 }) : json({ message: "Not Found" }, 404);
    }
    if (path === "/app/installations/42/access_tokens" && method === "POST") {
      if (!(await this.appAuthorized(headers))) return json({ message: "Bad credentials" }, 401);
      expect(JSON.parse(String(init?.body))).toEqual({
        repositories: ["handbook"],
        permissions: { contents: "read" },
      });
      return json(
        { token: INSTALLATION_TOKEN, expires_at: new Date(Date.now() + 3_600_000).toISOString() },
        201,
      );
    }
    if (headers.get("authorization") !== `Bearer ${INSTALLATION_TOKEN}`) {
      return json({ message: "Bad credentials" }, 401);
    }
    if (path === `/repos/${REPOSITORY}`) return json({ full_name: REPOSITORY, default_branch: this.branch });
    if (path === `/repos/${REPOSITORY}/branches/${encodeURIComponent(this.branch)}`) {
      return json({ name: this.branch, commit: { sha: this.commit, commit: { tree: { sha: this.tree } } } });
    }
    const tree = path.match(/^\/repos\/example\/handbook\/git\/trees\/([0-9a-f]+)$/);
    if (tree && url.searchParams.get("recursive") === "1") {
      const entries = this.trees.get(tree[1]!);
      return entries ? json({ sha: tree[1], tree: entries, truncated: false }) : json({}, 404);
    }
    if (contents) {
      const file = this.commits.get(url.searchParams.get("ref") ?? "")?.[decodeURIComponent(contents[1]!)];
      if (file === undefined) return json({ message: "Not Found" }, 404);
      const headers = this.withoutLength ? {} : { "content-length": String(Buffer.byteLength(file)) };
      if (!this.breakOff) return new Response(file, { headers });
      let sent = false;
      const broken = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent) return controller.error(new TypeError("terminated"));
          sent = true;
          controller.enqueue(new TextEncoder().encode(file.slice(0, 4)));
        },
      });
      return new Response(broken, { headers });
    }
    const blob = path.match(/^\/repos\/example\/handbook\/git\/blobs\/([0-9a-f]+)$/);
    if (blob) {
      const found = this.blobs.get(blob[1]!);
      if (!found) return json({ message: "Not Found" }, 404);
      this.downloads.push(found.path);
      return json({ sha: blob[1], content: Buffer.from(found.text).toString("base64"), encoding: "base64" });
    }
    return json({ message: "Not Found" }, 404);
  };
}

let github: FakeGitHub;

function setUpGitHub() {
  process.env.GITHUB_APP_ID = APP_ID;
  // As in an .env file: the key on one line with \n escapes.
  process.env.GITHUB_APP_PRIVATE_KEY = PRIVATE_KEY.trim().replace(/\n/g, "\\n");
  process.env.GITHUB_WEBHOOK_SECRET = SECRET;
  process.env.GITHUB_API_URL = API;
  resetConfigForTests();
}

function tearDownGitHub() {
  delete process.env.GITHUB_APP_ID;
  delete process.env.GITHUB_APP_PRIVATE_KEY;
  delete process.env.GITHUB_WEBHOOK_SECRET;
  delete process.env.GITHUB_API_URL;
  resetConfigForTests();
}

const frontmatter = (fields: string) => `---\n${fields}---\n\n`;

/** The IT knowledge base: pages for staff, some only for IT, and files that are not pages. */
const FIRST: Record<string, string> = {
  "README.md": "# The repository\n\nNot below docs/.\n",
  "scripts/setup.sh": "#!/bin/sh\necho setup\n",
  "docs/README.md":
    frontmatter("audience: staff\n") +
    "# IT handbook\n\nStart with the [laptop](devices/laptop.md) and the [VPN guide](network/vpn.md#setup).\n",
  "docs/devices/laptop.md":
    frontmatter("title: Laptop\naudience: staff\ntags: [hardware]\n") +
    "![The dock](../images/dock.png)\n\nRun the [setup script](../../scripts/setup.sh) once.\n",
  "docs/network/vpn.md":
    frontmatter("title: VPN\naudience: [it, staff]\n") + "## Setup\n\nBack to [the start](../README.md).\n",
  "docs/network/firewall.md": frontmatter("title: Firewall\naudience: it\n") + "Only for IT.\n",
  "docs/admin/keys.md": frontmatter("title: Keys\naudience: staff\ninternal: true\n") + "Kept in the safe.\n",
  "docs/notes.md": "No frontmatter, so not for staff.\n",
  "docs/images/dock.png": "not really a picture",
};

const SETTINGS = {
  repository: REPOSITORY,
  directory: "docs",
  include: [{ key: "audience", values: ["staff"] }],
  exclude: [{ key: "internal", values: ["true"] }],
};

async function livePages(spaceId: string) {
  return getDb()
    .select({ id: pages.id, path: pages.path, title: pages.title, markdown: pages.markdown })
    .from(pages)
    .where(and(eq(pages.spaceId, spaceId), isNull(pages.deletedAt)))
    .orderBy(asc(pages.path));
}

async function sourceOf(spaceId: string) {
  const [row] = await getDb().select().from(gitSources).where(eq(gitSources.spaceId, spaceId));
  return row!;
}

/** A superadmin creates the space "it" from the repository; the owner and the team read it. */
async function createGitSpace(options: { access?: "everyone" | "teams" } = {}) {
  const admin = await createHubUser("superadmin");
  const owner = await createUser();
  const reader = await createUser();
  const staff = await createTeam("Staff", [reader.id]);
  const created = await request("POST", "/api/v1/handbook/spaces", {
    userId: admin.id,
    body: {
      slug: "it",
      name: "IT",
      git: SETTINGS,
      ownerIds: [owner.id],
      ...(options.access === "teams" ? { access: "teams", teamIds: [staff.id] } : {}),
    },
  });
  expect(created.status).toBe(201);
  const [space] = await getDb().select().from(spaces).where(eq(spaces.slug, "it"));
  return { admin, owner, reader, staff, space: space!, created: created.body };
}

/** A delivery from GitHub, signed with `secret`; the helper sends `payload` as this JSON. */
function hook(event: string, payload: unknown, options: { secret?: string } = {}) {
  return request("POST", "/api/v1/hooks/handbook/github", {
    body: payload,
    headers: {
      "x-github-event": event,
      "x-github-delivery": "00000000-0000-4000-8000-000000000001",
      "x-hub-signature-256": signatureOf(options.secret ?? SECRET, JSON.stringify(payload)),
    },
  });
}

describe("spaces from GitHub", () => {
  beforeAll(setUpGitHub);
  afterAll(tearDownGitHub);
  beforeEach(async () => {
    await resetDatabase();
    resetGitHubForTests();
    github = new FakeGitHub();
    github.push(FIRST);
    vi.stubGlobal("fetch", github.fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("imports the pages the filters let in, with folder pages and links that work", async () => {
    const { space, created, owner } = await createGitSpace();
    expect(created).toMatchObject({
      slug: "it",
      source: "git",
      git: {
        repository: REPOSITORY,
        url: `${WEB}/${REPOSITORY}`,
        directory: "docs",
        commit: null,
        syncedAt: null,
      },
    });
    expect(created.git.syncRequestedAt).not.toBeNull();
    // No starter pages: everything comes from the repository.
    expect(await livePages(space.id)).toEqual([]);

    expect(await syncGitSpaces()).toEqual({ synced: 1 });
    const imported = await livePages(space.id);
    expect(imported.map((page) => [page.path, page.title])).toEqual([
      ["devices", "Devices"],
      ["devices/laptop", "Laptop"],
      ["home", "IT handbook"],
      ["network", "Network"],
      ["network/vpn", "VPN"],
    ]);
    const byPath = new Map(imported.map((page) => [page.path, page]));
    expect(byPath.get("home")!.markdown).toContain(
      "Start with the [laptop](/handbook/it/devices/laptop) and the [VPN guide](/handbook/it/network/vpn#setup).",
    );
    const laptop = byPath.get("devices/laptop")!.markdown;
    expect(laptop).toContain("![The dock](/api/v1/handbook/spaces/it/git/raw/docs/images/dock.png)");
    expect(laptop).toContain(`[setup script](${WEB}/${REPOSITORY}/blob/main/scripts/setup.sh)`);
    expect(laptop).toContain("hardware");
    expect(laptop).not.toContain("audience");
    expect(byPath.get("network/vpn")!.markdown).toContain("Back to [the start](/handbook/it/home).");
    // The link back to the top page counts as a link to it (backlinks, link checks).
    const vpnLinks = await getDb()
      .select({ to: pageLinks.toPageId })
      .from(pageLinks)
      .where(eq(pageLinks.fromPageId, byPath.get("network/vpn")!.id));
    expect(vpnLinks.map((link) => link.to)).toContain(byPath.get("home")!.id);

    // Only the Markdown files below docs/ were downloaded; the first sync reads them all once.
    expect(github.downloads.sort()).toEqual(
      [
        "docs/README.md",
        "docs/admin/keys.md",
        "docs/devices/laptop.md",
        "docs/network/firewall.md",
        "docs/network/vpn.md",
        "docs/notes.md",
      ].sort(),
    );
    // One installation token for the whole sync.
    expect(github.calls.filter((call) => call.endsWith("/access_tokens"))).toHaveLength(1);

    const [revision] = await getDb()
      .select()
      .from(pageRevisions)
      .where(eq(pageRevisions.pageId, byPath.get("devices/laptop")!.id));
    expect(revision).toMatchObject({
      authorId: null,
      via: "git",
      clientName: "GitHub",
      message: `Commit ${github.commit.slice(0, 7)}`,
    });

    const source = await sourceOf(space.id);
    expect(source).toMatchObject({ commit: github.commit, error: null, syncRequestedAt: null });
    expect(source.syncedAt).not.toBeNull();

    // The owner sees the state; the space says it is read-only.
    const detail = await request("GET", "/api/v1/handbook/spaces/it", { userId: owner.id });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      source: "git",
      abilities: { readOnly: true, editLive: false, propose: false, review: false, manage: true },
      git: { repository: REPOSITORY, commit: github.commit, error: null, skipped: [] },
    });
  });

  it("gives the pages the readers of the space in the shared index", async () => {
    const { space, owner, staff } = await createGitSpace({ access: "teams" });
    await syncGitSpaces();
    const laptop = (await livePages(space.id)).find((page) => page.path === "devices/laptop")!;
    const document = await handbookKnowledge.document(getDb(), laptop.id);
    expect(document).toMatchObject({
      title: "Laptop",
      path: "/handbook/it/devices/laptop",
      readers: { teams: [staff.id], people: [owner.id] },
    });
  });

  it("shows the images of its pages to their readers through the Hub, and no other files", async () => {
    const files = { ...FIRST };
    files["docs/devices/laptop.md"] += "\n![Floor plan](../images/plan.svg)\n";
    // Only on a page the filters leave out, and on no page at all.
    files["docs/network/firewall.md"] += "\n![Rack](../images/rack.png)\n";
    files["docs/images/plan.svg"] = "<svg xmlns='http://www.w3.org/2000/svg'/>";
    files["docs/images/rack.png"] = "the rack";
    files["docs/images/secret.png"] = "a secret";
    github.push(files);
    const { reader } = await createGitSpace({ access: "teams" });
    const outsider = await createUser();
    await syncGitSpaces();
    const image = (path: string, userId: string, headers?: Record<string, string>) =>
      request("GET", `/api/v1/handbook/spaces/it/git/raw/${path}`, { userId, headers });

    github.calls = [];
    const dock = await image("docs/images/dock.png", reader.id);
    expect(dock.status).toBe(200);
    expect(dock.body).toBe("not really a picture");
    expect(Object.fromEntries(dock.headers)).toMatchObject({
      "content-type": "image/png",
      "content-length": "20",
      "content-disposition": `inline; filename="dock.png"; filename*=UTF-8''dock.png`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-cache",
      etag: `"${gitSha("not really a picture")}"`,
    });
    // Read with the installation token, at the commit the pages are from.
    expect(github.calls).toContain(`GET /repos/${REPOSITORY}/contents/docs/images/dock.png`);

    // The browser asks again with the ETag: the same image, so GitHub is not asked.
    github.calls = [];
    const again = await image("docs/images/dock.png", reader.id, {
      "if-none-match": dock.headers.get("etag")!,
    });
    expect(again.status).toBe(304);
    expect(github.calls).toEqual([]);

    // SVG shows in the page but downloads when opened on its own.
    const plan = await image("docs/images/plan.svg", reader.id);
    expect(plan.status).toBe(200);
    expect(plan.headers.get("content-type")).toBe("image/svg+xml");
    expect(plan.headers.get("content-disposition")).toMatch(/^attachment;/);

    // Not for people who do not read the space; no image a shown page does not show; no other files.
    expect((await image("docs/images/dock.png", outsider.id)).status).toBe(404);
    expect((await image("docs/images/rack.png", reader.id)).status).toBe(404);
    expect((await image("docs/images/secret.png", reader.id)).status).toBe(404);
    expect((await image("docs/network/firewall.md", reader.id)).status).toBe(404);
    expect((await image("docs/images/../network/firewall.md", reader.id)).status).toBe(404);

    // GitHub cannot be reached: a plain error, nothing kept.
    github.down = true;
    const failed = await image("docs/images/dock.png", reader.id);
    expect(failed.status).toBe(502);
    expect(failed.headers.get("cache-control")).toBe("private, no-store");
  });

  it("asks GitHub for an image again only when the image changed, not after each commit", async () => {
    const { owner, reader } = await createGitSpace();
    await syncGitSpaces();
    const image = (headers?: Record<string, string>) =>
      request("GET", "/api/v1/handbook/spaces/it/git/raw/docs/images/dock.png", {
        userId: reader.id,
        headers,
      });
    const reads = () => github.calls.filter((call) => call.endsWith("/contents/docs/images/dock.png"));
    const sync = async (files: Record<string, string>) => {
      github.push(files);
      expect(
        (await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id })).status,
      ).toBe(202);
      expect(await syncGitSpaces()).toEqual({ synced: 1 });
    };

    github.calls = [];
    const first = await image();
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag")!;

    // Two commits that leave the image as it is: the browser's copy stays good.
    await sync({ ...FIRST, "docs/notes.md": "Changed.\n" });
    await sync({ ...FIRST, "docs/notes.md": "Changed again.\n" });
    expect((await image({ "if-none-match": etag })).status).toBe(304);
    expect(reads()).toHaveLength(1);

    // The image changes: the browser gets the new one.
    await sync({ ...FIRST, "docs/images/dock.png": "a new picture" });
    const changed = await image({ "if-none-match": etag });
    expect(changed.status).toBe(200);
    expect(changed.body).toBe("a new picture");
    expect(changed.headers.get("etag")).not.toBe(etag);
    expect(reads()).toHaveLength(2);
  });

  it("exports the images its pages show into the zip, so the Markdown shows them outside the Hub", async () => {
    const files = { ...FIRST };
    // A draft shows the secret; the laptop page names it only with the Hub's address.
    files["docs/devices/tablet.md"] =
      frontmatter("title: Tablet\naudience: staff\nstatus: draft\n") + "![Secret](../images/secret.png)\n";
    files["docs/devices/laptop.md"] +=
      "\n![Secret](/api/v1/handbook/spaces/it/git/raw/docs/images/secret.png)\n";
    files["docs/images/secret.png"] = "a secret";
    github.push(files);
    const { owner, reader } = await createGitSpace();
    await syncGitSpaces();
    const exported = async () => {
      const response = await testApp().request("/api/v1/handbook/spaces/it/export", {
        headers: { "x-test-user": reader.id },
      });
      expect(response.status).toBe(200);
      return unzipSync(new Uint8Array(await response.arrayBuffer()));
    };
    const images = (zip: Record<string, Uint8Array>) =>
      Object.keys(zip).filter((name) => name.startsWith("files/"));

    // Only the images of the pages the reader sees: not the draft's.
    const zip = await exported();
    expect(strFromU8(zip["devices/laptop.md"]!)).toContain("![The dock](/files/github/docs/images/dock.png)");
    expect(strFromU8(zip["files/github/docs/images/dock.png"]!)).toBe("not really a picture");
    expect(images(zip)).toEqual(["files/github/docs/images/dock.png"]);

    // GitHub breaks off while it sends the image: the image is left out, the zip stays whole.
    github.breakOff = true;
    const whole = await exported();
    expect(Object.keys(whole)).toContain("devices/laptop.md");
    expect(images(whole)).toEqual([]);
    github.breakOff = false;

    // GitHub cannot be reached: the image is left out, the pages still export.
    github.down = true;
    const partial = await exported();
    expect(Object.keys(partial)).toContain("devices/laptop.md");
    expect(images(partial)).toEqual([]);
    github.down = false;

    // An image larger than MAX_UPLOAD_MB is left out, also when GitHub does not say its size.
    github.push({ ...files, "docs/images/dock.png": "x".repeat(1024 * 1024 + 1) });
    expect((await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id })).status).toBe(
      202,
    );
    expect(await syncGitSpaces()).toEqual({ synced: 1 });
    process.env.MAX_UPLOAD_MB = "1";
    resetConfigForTests();
    try {
      expect(images(await exported())).toEqual([]);
      github.withoutLength = true;
      expect(images(await exported())).toEqual([]);
    } finally {
      delete process.env.MAX_UPLOAD_MB;
      resetConfigForTests();
    }
  });

  it("links each page to its file on GitHub, on the default branch, for every reader", async () => {
    const { space, reader, admin } = await createGitSpace();
    const fileOf = async (path: string, userId = reader.id) => {
      const response = await request("GET", `/api/v1/handbook/spaces/it/pages/by-path?path=${path}`, {
        userId,
      });
      expect(response.status).toBe(200);
      return response.body.gitFileUrl;
    };
    // Before the first sync there are no pages; after it, each page names its file.
    await syncGitSpaces();
    expect(await fileOf("devices/laptop")).toBe(`${WEB}/${REPOSITORY}/blob/main/docs/devices/laptop.md`);
    expect(await fileOf("home")).toBe(`${WEB}/${REPOSITORY}/blob/main/docs/README.md`);
    // A folder's page without a README has no file.
    expect(await fileOf("devices")).toBeNull();

    // A new default branch: the next sync notes it, also without a new commit.
    github.branch = "release/2027";
    await getDb()
      .update(gitSources)
      .set({ syncRequestedAt: sql`now()` })
      .where(eq(gitSources.spaceId, space.id));
    expect(await syncGitSpaces()).toEqual({ unchanged: 1 });
    expect(await fileOf("network/vpn", admin.id)).toBe(
      `${WEB}/${REPOSITORY}/blob/release/2027/docs/network/vpn.md`,
    );

    // Pages of other spaces link to no file.
    await request("POST", "/api/v1/handbook/spaces", {
      userId: admin.id,
      body: { slug: "hr", name: "HR", ownerIds: [admin.id] },
    });
    const other = await request("POST", "/api/v1/handbook/spaces/hr/pages", {
      userId: admin.id,
      body: { markdown: "---\ntitle: Leave\n---\n\nAsk your lead.\n" },
    });
    expect(other.status).toBe(201);
    expect(other.body.gitFileUrl).toBeNull();
  });

  it("follows new commits, downloads only what changed, and does nothing for the same commit", async () => {
    const { space, owner } = await createGitSpace();
    await syncGitSpaces();
    const before = new Map((await livePages(space.id)).map((page) => [page.path, page]));

    // Changes the laptop page, adds a phone page and removes the VPN page.
    const second = { ...FIRST };
    second["docs/devices/laptop.md"] = FIRST["docs/devices/laptop.md"]!.replace("once", "twice");
    second["docs/devices/phone.md"] = frontmatter("title: Phone\naudience: staff\n") + "Call IT.\n";
    delete second["docs/network/vpn.md"];
    github.push(second);
    github.downloads = [];

    const push = await hook("push", {
      ref: "refs/heads/main",
      repository: { full_name: "Example/Handbook", default_branch: "main" },
    });
    expect(push.status).toBe(200);
    expect(push.body).toEqual({ ok: true, message: "Sync requested for 1 space" });
    expect((await sourceOf(space.id)).syncRequestedAt).not.toBeNull();

    expect(await syncGitSpaces()).toEqual({ synced: 1 });
    // The changed and the new file; the start page too, as its VPN link now leads to GitHub.
    expect(github.downloads.sort()).toEqual(
      ["docs/README.md", "docs/devices/laptop.md", "docs/devices/phone.md"].sort(),
    );
    const after = await livePages(space.id);
    expect(after.map((page) => page.path)).toEqual(["devices", "devices/laptop", "devices/phone", "home"]);
    const byPath = new Map(after.map((page) => [page.path, page]));
    expect(byPath.get("devices/laptop")!.id).toBe(before.get("devices/laptop")!.id);
    expect(byPath.get("devices/laptop")!.markdown).toContain("twice");
    expect(byPath.get("home")!.markdown).toContain(
      `[VPN guide](${WEB}/${REPOSITORY}/blob/main/docs/network/vpn.md#setup)`,
    );
    expect(byPath.get("devices")!.markdown).toBe(before.get("devices")!.markdown);
    const [removed] = await getDb()
      .select()
      .from(pages)
      .where(eq(pages.id, before.get("network/vpn")!.id));
    expect(removed!.deletedAt).not.toBeNull();

    // The same commit again: one look at the head, nothing downloaded, nothing saved.
    const revisions = await getDb().select().from(pageRevisions);
    const sync = await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id });
    expect(sync.status).toBe(202);
    github.downloads = [];
    github.calls = [];
    expect(await syncGitSpaces()).toEqual({ unchanged: 1 });
    expect(github.downloads).toEqual([]);
    expect(github.calls.some((call) => call.includes("/git/trees/"))).toBe(false);
    expect(await getDb().select().from(pageRevisions)).toHaveLength(revisions.length);
    expect((await sourceOf(space.id)).syncRequestedAt).toBeNull();
    // Nothing due: the job leaves it alone until the next push or a day later.
    expect(await syncGitSpaces()).toEqual({});
  });

  it("shows readers no text a commit takes out while it publishes the draft above", async () => {
    const { space, owner } = await createGitSpace();
    const reader = await createUser();
    const plan = "docs/plan/README.md";
    const [costs, people] = ["docs/plan/costs.md", "docs/plan/people.md"];
    const commit = async (files: Record<string, string>) => {
      github.push({ ...FIRST, ...files });
      await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id });
      expect(await syncGitSpaces()).toEqual({ synced: 1 });
    };
    const page = (title: string, text: string, status = "active") =>
      frontmatter(`title: ${title}\naudience: staff\nstatus: ${status}\n`) + `${text}\n`;
    const draft = { [plan]: page("Plan", "Soon.", "draft") };
    await commit({
      ...draft,
      [costs]: page("Costs", "Secret sum."),
      [people]: page("People", "Secret names."),
    });
    await commit({ ...draft, [costs]: page("Costs", "Secret sum.") });
    // Publishes the plan, changes one page below it and brings the other one back.
    await commit({
      [plan]: page("Plan", "Now."),
      [costs]: page("Costs", "Open sum."),
      [people]: page("People", "Open names."),
    });
    for (const path of ["plan/costs", "plan/people"]) {
      const [row] = await getDb()
        .select({ id: pages.id, revision: pages.revision })
        .from(pages)
        .where(and(eq(pages.spaceId, space.id), eq(pages.path, path)));
      const url = `/api/v1/handbook/pages/${row!.id}/revisions`;
      const list = await request("GET", url, { userId: reader.id });
      expect(list.body.items.map((item: { number: number }) => item.number)).toEqual([row!.revision]);
      const newest = await request("GET", `${url}/${row!.revision}`, { userId: reader.id });
      expect(newest.body.markdown).toContain("Open");
      expect(newest.body.previousMarkdown).toBeNull();
    }
  });

  it("reads every file again after a change of the import, also for the same commit", async () => {
    github.push({ ...FIRST, "docs/broken.md": "---\ntitle: [unclosed\n---\n\nText.\n" });
    const { space, owner } = await createGitSpace();
    await syncGitSpaces();
    const synced = await sourceOf(space.id);
    expect(synced.importVersion).toBe(IMPORT_VERSION);
    expect(synced.skipped).toEqual([
      expect.objectContaining({ file: "docs/broken.md", code: "frontmatter_invalid" }),
    ]);
    const revisions = async () =>
      (await getDb().select({ revision: pages.revision }).from(pages).where(eq(pages.spaceId, space.id)))
        .map((page) => page.revision)
        .sort();
    const before = await revisions();

    // As an older import stored it: the reason in English only.
    const legacy = synced.skipped.map(({ file, reason }) => ({ file, reason }));
    await getDb()
      .update(gitSources)
      .set({ skipped: legacy, importVersion: IMPORT_VERSION - 1 })
      .where(eq(gitSources.spaceId, space.id));
    await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id });
    github.downloads = [];
    expect(await syncGitSpaces()).toEqual({ synced: 1 });
    expect(github.downloads.sort()).toEqual(Object.keys(synced.files).sort());
    const after = await sourceOf(space.id);
    expect(after.importVersion).toBe(IMPORT_VERSION);
    expect(after.skipped).toEqual(synced.skipped);
    expect(after.files).toEqual(synced.files);
    // The same Markdown: no page got a new revision.
    expect(await revisions()).toEqual(before);

    // The current import synced this commit: it is left alone again.
    await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id });
    expect(await syncGitSpaces()).toEqual({ unchanged: 1 });
  });

  it("takes pushes to the default branch only, signed with the secret", async () => {
    const { space } = await createGitSpace();
    await syncGitSpaces();
    const push = { ref: "refs/heads/main", repository: { full_name: REPOSITORY, default_branch: "main" } };

    const forged = await hook("push", push, { secret: "another-secret-entirely" });
    expect(forged.status).toBe(401);
    expect((await sourceOf(space.id)).syncRequestedAt).toBeNull();

    expect((await hook("ping", { zen: "Keep it simple." })).status).toBe(200);
    expect((await hook("issues", { action: "opened" })).status).toBe(202);
    const branch = await hook("push", { ...push, ref: "refs/heads/feature" });
    expect(branch.status).toBe(202);
    expect((await sourceOf(space.id)).syncRequestedAt).toBeNull();
    const other = await hook("push", {
      ...push,
      repository: { ...push.repository, full_name: "example/other" },
    });
    expect(other.body).toEqual({ ok: true, message: "No space comes from this repository" });

    expect((await hook("push", push)).status).toBe(200);
    expect((await sourceOf(space.id)).syncRequestedAt).not.toBeNull();

    // Without the secret the Hub cannot check deliveries.
    delete process.env.GITHUB_WEBHOOK_SECRET;
    resetConfigForTests();
    expect((await hook("push", push)).status).toBe(503);
    process.env.GITHUB_WEBHOOK_SECRET = SECRET;
    resetConfigForTests();

    await enableModule(getDb(), "handbook", false);
    expect((await hook("push", push)).status).toBe(404);
  });

  it("refuses changes from the web app, change sets and AI apps", async () => {
    const { admin, owner, space } = await createGitSpace();
    await syncGitSpaces();
    const laptop = (await livePages(space.id)).find((page) => page.path === "devices/laptop")!;
    const [row] = await getDb().select().from(pages).where(eq(pages.id, laptop.id));

    for (const userId of [admin.id, owner.id]) {
      const edit = await request("PUT", `/api/v1/handbook/pages/${laptop.id}`, {
        userId,
        body: { markdown: laptop.markdown.replace("twice", "never"), baseRevision: row!.revision },
      });
      expect(edit.status).toBe(403);
      expect(edit.body.error.message).toBe(READ_ONLY);
    }
    const attempts = [
      request("POST", "/api/v1/handbook/spaces/it/pages", {
        userId: owner.id,
        body: { markdown: "---\ntitle: New\n---\n\nText.\n" },
      }),
      request("DELETE", `/api/v1/handbook/pages/${laptop.id}`, { userId: owner.id }),
      request("POST", `/api/v1/handbook/pages/${laptop.id}/lock`, { userId: owner.id }),
      request("POST", "/api/v1/handbook/change-sets", {
        userId: owner.id,
        body: { space: "it", title: "Better laptop page" },
      }),
      request("POST", "/api/v1/handbook/change-sets", {
        token: await createToken(owner.id),
        body: { space: "it", title: "Better laptop page" },
      }),
    ];
    for (const attempt of await Promise.all(attempts)) {
      expect(attempt.status).toBe(403);
      expect(attempt.body.error.message).toBe(READ_ONLY);
    }

    // Its name may change, but not properties or page types of its own.
    expect(
      (await request("PATCH", "/api/v1/handbook/spaces/it", { userId: owner.id, body: { name: "IT desk" } }))
        .status,
    ).toBe(200);
    expect(
      (
        await request("PATCH", "/api/v1/handbook/spaces/it", {
          userId: admin.id,
          body: { pageTypes: [{ key: "guide", label: "Guide" }] },
        })
      ).status,
    ).toBe(422);

    // AI apps learn that it is read-only, and their writes are refused.
    const token = await connectApp(owner.id, "Claude");
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const response = await request("POST", "/mcp", {
        token,
        body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      });
      expect(response.status).toBe(200);
      return response.body.result as { isError?: boolean; content: { text: string }[] };
    };
    const listed = await rpc("list_spaces", {});
    expect(listed.isError).toBeFalsy();
    expect(listed.content[0]!.text).toContain("read-only");
    const started = await rpc("start_change_set", { space: "it", title: "Better laptop page" });
    expect(started.isError).toBe(true);
    expect(started.content[0]!.text).toContain(READ_ONLY);
    expect(await livePages(space.id)).toHaveLength(5);
  });

  it("syncs a space once when two workers run the job at the same time", async () => {
    const { space } = await createGitSpace();
    const runs = await Promise.all([syncGitSpaces(), syncGitSpaces()]);
    const statuses = runs.flatMap((counts) =>
      Object.entries(counts).map(([status, count]) => `${status}:${count}`),
    );
    expect(statuses).toContain("synced:1");
    expect(statuses.filter((status) => status.startsWith("synced"))).toHaveLength(1);
    expect(await livePages(space.id)).toHaveLength(5);
  });

  it("stores why a sync failed as a code with what it names, and in plain words", async () => {
    const { space, owner, reader } = await createGitSpace();
    github.installed = false;
    expect(await syncGitSpaces()).toEqual({ failed: 1 });
    let source = await sourceOf(space.id);
    expect(source).toMatchObject({
      error: `The GitHub App has no access to ${REPOSITORY}`,
      errorCode: "github_no_access",
      errorDetails: { repository: REPOSITORY, status: 404 },
      commit: null,
    });
    expect(source.syncRequestedAt).toBeNull();
    expect(source.checkedAt).not.toBeNull();
    // Owners see why, as a code for their language; readers only that it comes from GitHub.
    const forOwner = await request("GET", "/api/v1/handbook/spaces/it", { userId: owner.id });
    expect(forOwner.body.git).toMatchObject({
      error: `The GitHub App has no access to ${REPOSITORY}`,
      errorCode: "github_no_access",
      errorDetails: { repository: REPOSITORY, status: 404 },
    });
    const forReader = await request("GET", "/api/v1/handbook/spaces/it", { userId: reader.id });
    expect(forReader.body.git.repository).toBe(REPOSITORY);
    for (const hidden of ["error", "errorCode", "errorDetails", "skipped"]) {
      expect(forReader.body.git).not.toHaveProperty(hidden);
    }

    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    resetConfigForTests();
    try {
      expect(
        (await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id })).status,
      ).toBe(202);
      expect(await syncGitSpaces()).toEqual({ failed: 1 });
      source = await sourceOf(space.id);
      expect(source).toMatchObject({
        error: "The GitHub App is not set up",
        errorCode: "github_not_set_up",
        errorDetails: { repository: REPOSITORY },
      });
    } finally {
      setUpGitHub();
    }

    // Once the app is installed, the next sync works and clears the error.
    github.installed = true;
    await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: owner.id });
    expect(await syncGitSpaces()).toEqual({ synced: 1 });
    expect(await sourceOf(space.id)).toMatchObject({ error: null, errorCode: null, errorDetails: null });
  });

  it("lets only superadmins change where the pages come from", async () => {
    const { admin, owner, reader, space } = await createGitSpace();
    await syncGitSpaces();
    const settings = { ...SETTINGS, exclude: [] };
    const ordinary = await createUser({ isAdmin: true });
    expect(
      (await request("PUT", "/api/v1/handbook/spaces/it/git", { userId: ordinary.id, body: settings }))
        .status,
    ).toBe(403);
    expect(
      (
        await request("POST", "/api/v1/handbook/spaces", {
          userId: ordinary.id,
          body: { slug: "docs", name: "Docs", git: settings },
        })
      ).status,
    ).toBe(403);

    expect(
      (await request("PUT", "/api/v1/handbook/spaces/it/git", { userId: owner.id, body: settings })).status,
    ).toBe(403);
    expect(
      (
        await request("PUT", "/api/v1/handbook/spaces/it/git", {
          token: await createToken(admin.id),
          body: settings,
        })
      ).status,
    ).toBe(403);
    expect((await request("POST", "/api/v1/handbook/spaces/it/git/sync", { userId: reader.id })).status).toBe(
      403,
    );
    for (const repository of ["no-owner", "example/../handbook", "https://github.com/example/handbook"]) {
      expect(
        (
          await request("PUT", "/api/v1/handbook/spaces/it/git", {
            userId: admin.id,
            body: { ...settings, repository },
          })
        ).status,
      ).toBe(422);
    }
    expect(
      (
        await request("PUT", "/api/v1/handbook/spaces/it/git", {
          userId: admin.id,
          body: { ...settings, directory: "../outside" },
        })
      ).status,
    ).toBe(422);

    const changed = await request("PUT", "/api/v1/handbook/spaces/it/git", {
      userId: admin.id,
      body: settings,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.git).toMatchObject({ exclude: [], commit: null });
    expect(changed.body.git.syncRequestedAt).not.toBeNull();
    // Its files are read again, on whichever branch the next sync finds.
    expect(await sourceOf(space.id)).toMatchObject({ files: {}, branch: null });

    // The next sync takes the page the exclude rule left out before.
    await syncGitSpaces();
    expect((await livePages(space.id)).map((page) => page.path)).toContain("admin/keys");

    // Only spaces from GitHub have these settings.
    const pagesSpace = await request("POST", "/api/v1/handbook/spaces", {
      userId: admin.id,
      body: { slug: "office", name: "Office" },
    });
    expect(pagesSpace.body.source).toBe("pages");
    const notGit = await request("PUT", "/api/v1/handbook/spaces/office/git", {
      userId: admin.id,
      body: settings,
    });
    expect(notGit.status).toBe(422);
    expect(notGit.body.error.message).toBe("This space does not come from GitHub");

    const audit = await request("GET", "/api/v1/handbook/admin/spaces", { userId: admin.id });
    expect(audit.status).toBe(200);
    expect(audit.body.items.find((item: { slug: string }) => item.slug === "it")).toMatchObject({
      source: "git",
      git: { repository: REPOSITORY, exclude: [] },
    });
  });
});
