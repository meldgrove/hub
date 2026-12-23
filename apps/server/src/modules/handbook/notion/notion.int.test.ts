import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { zipSync } from "fflate";
import { getDb } from "../../../db/client";
import { enableModule } from "../../../core/modules";
import {
  createPage,
  createTeam,
  createUser,
  mergeChangeSet,
  request,
  resetDatabase,
} from "../../../test/handbook";
import { runCli } from "../../../cli";
import { changeSetItems, changeSets, files, pages, spaceMembers, spaces, spaceTeams } from "../schema";

vi.mock("../../../auth/resolve", () => import("../../../test/resolve-mock"));

const TOP = "a".repeat(32);
const POLICY = "b".repeat(32);
const enc = (value: string) => new TextEncoder().encode(value);

/** A Notion export of one page with a subpage, an image and an attachment. */
function notionZip(): Uint8Array {
  return zipSync({
    [`Guide ${TOP}.md`]: enc(`# Guide\n\nStart with the [policy](Guide%20${TOP}/Policy%20${POLICY}.md).\n`),
    [`Guide ${TOP}/Policy ${POLICY}.md`]: enc(
      `# Policy\n\n![chart.png](Policy%20${POLICY}/chart.png)\n\n[Form](Policy%20${POLICY}/form.pdf)\n`,
    ),
    [`Guide ${TOP}/Policy ${POLICY}/chart.png`]: new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
    [`Guide ${TOP}/Policy ${POLICY}/form.pdf`]: enc("%PDF-1.4"),
  });
}

describe("moving a Notion export into a space with the commands", () => {
  let folder: string;
  let zipFile: string;
  let output: string[];
  let errors: string[];

  beforeEach(async () => {
    await resetDatabase();
    folder = await mkdtemp(path.join(tmpdir(), "notion-"));
    zipFile = path.join(folder, "export.zip");
    await writeFile(zipFile, notionZip());
    output = [];
    errors = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      output.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      errors.push(String(chunk));
      return true;
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(folder, { recursive: true, force: true });
  });

  async function setUp() {
    const admin = await createUser({ isAdmin: true, email: "admin@example.org" });
    const owner = await createUser({ email: "owner@example.org", name: "Owner" });
    const reader = await createUser({ email: "reader@example.org" });
    const team = await createTeam("Finance", [reader.id]);
    const code = await runCli([
      "handbook",
      "create-space",
      "--as",
      "admin@example.org",
      "--slug",
      "money",
      "--name",
      "Money matters",
      "--teams",
      "Finance",
      "--owners",
      "owner@example.org",
    ]);
    expect(errors).toEqual([]);
    expect(code).toBe(0);
    return { admin, owner, reader, team };
  }

  it("creates a space for chosen teams with its owners", async () => {
    const { owner, team } = await setUp();
    const [space] = await getDb().select().from(spaces).where(eq(spaces.slug, "money"));
    expect(space).toMatchObject({ name: "Money matters", access: "teams", source: "pages" });
    expect(await getDb().select().from(spaceTeams).where(eq(spaceTeams.spaceId, space!.id))).toEqual([
      expect.objectContaining({ teamId: team.id }),
    ]);
    expect(await getDb().select().from(spaceMembers).where(eq(spaceMembers.spaceId, space!.id))).toEqual([
      expect.objectContaining({ userId: owner.id, role: "owner" }),
    ]);
    expect(output.join("")).toContain(
      "Created the space Money matters: http://localhost:3000/handbook/money",
    );
  });

  it("refuses to create a space for people who are not admins", async () => {
    await setUp();
    const code = await runCli([
      "handbook",
      "create-space",
      "--as",
      "owner@example.org",
      "--slug",
      "x",
      "--name",
      "X",
    ]);
    expect(code).toBe(1);
    expect(errors.join("")).toContain("Only admins create spaces");
  });

  it("imports the export as a change set for review, which the owner merges", async () => {
    const { owner, reader } = await setUp();
    const code = await runCli([
      "handbook",
      "import-notion",
      zipFile,
      "--space",
      "money",
      "--as",
      "owner@example.org",
    ]);
    expect(errors).toEqual([]);
    expect(code).toBe(0);
    expect(output.join("")).toContain("Change set 1: 2 pages, 2 uploads.");

    const [changeSet] = await getDb().select().from(changeSets);
    expect(changeSet).toMatchObject({
      title: "Import from Notion: Guide",
      status: "in_review",
      authorId: owner.id,
      channel: "cli",
      clientName: "Notion import",
    });
    expect(changeSet!.description).toContain("2 pages and 2 images and files");
    const items = await getDb().select().from(changeSetItems).orderBy(asc(changeSetItems.path));
    expect(items.map((item) => [item.path, item.action])).toEqual([
      ["home", "create"],
      ["policy", "create"],
    ]);
    const uploads = await getDb().select().from(files).orderBy(asc(files.name));
    expect(uploads.map((file) => [file.name, file.contentType])).toEqual([
      ["chart.png", "image/png"],
      ["form.pdf", "application/pdf"],
    ]);
    const policy = items.find((item) => item.path === "policy")!.markdown!;
    expect(policy).toContain(`![chart.png](/api/v1/handbook/files/${uploads[0]!.id}/chart.png)`);
    expect(policy).toContain(`[Form](/api/v1/handbook/files/${uploads[1]!.id}/form.pdf)`);
    expect(items.find((item) => item.path === "home")!.markdown).toContain(
      "[policy](/handbook/money/policy)",
    );
    // Nothing is live yet, and the space's readers do not see it before the merge.
    expect(await getDb().select().from(pages)).toEqual([]);

    const merged = await mergeChangeSet(1, { userId: owner.id });
    expect(merged.status).toBe(200);
    const live = await getDb().select().from(pages).orderBy(asc(pages.path));
    expect(live.map((page) => [page.path, page.title])).toEqual([
      ["home", "Guide"],
      ["policy", "Policy"],
    ]);
    const image = await request("GET", `/api/v1/handbook/files/${uploads[0]!.id}/chart.png`, {
      userId: reader.id,
    });
    expect(image.status).toBe(200);
  });

  it("only lists what it would do on a dry run", async () => {
    await setUp();
    const code = await runCli([
      "handbook",
      "import-notion",
      zipFile,
      "--space",
      "money",
      "--as",
      "owner@example.org",
      "--dry-run",
    ]);
    expect(code).toBe(0);
    expect(output.join("")).toContain(
      `http://localhost:3000/handbook/money/policy  ←  Guide ${TOP}/Policy ${POLICY}.md`,
    );
    expect(await getDb().select().from(changeSets)).toEqual([]);
    expect(await getDb().select().from(files)).toEqual([]);
  });

  it("refuses an import onto pages that exist, and people who cannot read the space", async () => {
    await setUp();
    await runCli(["handbook", "import-notion", zipFile, "--space", "money", "--as", "owner@example.org"]);
    await mergeChangeSet(1, {
      userId: (await getDb().select().from(changeSets))[0]!.authorId!,
    });
    errors = [];
    expect(
      await runCli(["handbook", "import-notion", zipFile, "--space", "money", "--as", "owner@example.org"]),
    ).toBe(1);
    expect(errors.join("")).toContain("The space has pages at these paths already: home, policy");

    await createUser({ email: "outsider@example.org" });
    errors = [];
    expect(
      await runCli([
        "handbook",
        "import-notion",
        zipFile,
        "--space",
        "money",
        "--as",
        "outsider@example.org",
      ]),
    ).toBe(1);
    expect(errors.join("")).toContain("No such space");
    expect(await getDb().select().from(changeSets)).toHaveLength(1);
  });

  it("changes no page that appears at one of its paths while it runs", async () => {
    await setUp();
    const [space] = await getDb().select().from(spaces).where(eq(spaces.slug, "money"));
    // Someone adds the page after the import has looked for taken paths.
    const service = await import("../changes/service");
    const { createChangeSet } = service;
    vi.spyOn(service, "createChangeSet").mockImplementation(async (...args) => {
      await createPage(space!, { title: "Policy" });
      return createChangeSet(...args);
    });
    const code = await runCli([
      "handbook",
      "import-notion",
      zipFile,
      "--space",
      "money",
      "--as",
      "owner@example.org",
    ]);
    expect(code).toBe(1);
    expect(errors.join("")).toContain("A page with the path “policy” exists already");
    expect(await getDb().select().from(changeSets)).toMatchObject([{ status: "closed" }]);
    expect(await getDb().select().from(changeSetItems)).toMatchObject([{ path: "home", action: "create" }]);
  });

  it("does not name a draft that the person may not see", async () => {
    await setUp();
    const [space] = await getDb().select().from(spaces).where(eq(spaces.slug, "money"));
    await createPage(space!, { title: "Policy", markdown: "---\ntitle: Policy\nstatus: draft\n---\n" });
    const code = await runCli([
      "handbook",
      "import-notion",
      zipFile,
      "--space",
      "money",
      "--as",
      "reader@example.org",
      "--dry-run",
    ]);
    expect(errors).toEqual([]);
    expect(code).toBe(0);
  });

  it("refuses its commands while the Handbook is off", async () => {
    await setUp();
    await enableModule(getDb(), "handbook", false);
    errors = [];
    expect(
      await runCli(["handbook", "import-notion", zipFile, "--space", "money", "--as", "owner@example.org"]),
    ).toBe(1);
    expect(errors.join("")).toContain("The module handbook is off");
  });

  it("lists the commands for an unknown one", async () => {
    expect(await runCli(["handbook", "nope"])).toBe(2);
    expect(errors.join("")).toContain("No such command: handbook nope");
    expect(output.join("")).toContain("handbook import-notion <export.zip | ->");
  });
});
