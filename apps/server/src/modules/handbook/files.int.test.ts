import { existsSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asc, sql } from "drizzle-orm";
import { config } from "../../config";
import { getDb } from "../../db/client";
import { files } from "./schema";
import { unzipSync } from "fflate";
import {
  createPage,
  createSpace,
  createTeam,
  createUser,
  request,
  resetDatabase,
  testApp,
} from "../../test/handbook";
import { pruneUnusedUploads } from "./files";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

describe("unused uploads", () => {
  beforeEach(resetDatabase);

  it("are removed after a day unless saved content ever mentioned them", async () => {
    const owner = await createUser();
    const space = await createSpace({ slug: "it", members: { [owner.id]: "owner" } });
    const page = await createPage(space, { title: "VPN", body: "Text.\n" });
    const upload = async (name: string) => {
      const form = new FormData();
      form.append("file", new File(["png"], name, { type: "image/png" }));
      const response = await request("POST", "/api/v1/handbook/spaces/it/files", { userId: owner.id, form });
      expect(response.status).toBe(201);
      return response.body as { url: string; markdown: string };
    };
    const inPage = await upload("page.png");
    const inDraft = await upload("draft.png");
    const inItem = await upload("item.png");
    const inChangeSet = await upload("change-set.png");
    const inComment = await upload("comment.png");
    const inDescription = await upload("description.png");
    const inTemplate = await upload("template.png");
    await upload("unused.png");

    await createPage(space, { title: "Uses image", body: `${inPage.markdown}\n` });
    const draft = await request("PUT", `/api/v1/handbook/pages/${page.id}/draft`, {
      userId: owner.id,
      body: { markdown: `---\ntitle: VPN\n---\n\n${inDraft.markdown}\n`, baseRevision: page.revision },
    });
    expect(draft.status).toBe(200);
    const changeSet = await request("POST", "/api/v1/handbook/change-sets", {
      userId: owner.id,
      body: { space: "it", title: "Images", description: `See ${inChangeSet.markdown}` },
    });
    expect(changeSet.status).toBe(201);
    const number = changeSet.body.number as number;
    const item = await request("PUT", `/api/v1/handbook/change-sets/${number}/pages`, {
      userId: owner.id,
      body: { path: "printers", markdown: `---\ntitle: Printers\n---\n\n${inItem.markdown}\n` },
    });
    expect(item.status).toBe(200);
    const comment = await request("POST", `/api/v1/handbook/change-sets/${number}/comments`, {
      userId: owner.id,
      body: { body: `Like this? ${inComment.markdown}` },
    });
    expect(comment.status).toBe(200);
    const settings = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: owner.id,
      body: {
        description: `IT ${inDescription.markdown}`,
        pageTypes: [{ key: "how-to", label: "How-to", template: `${inTemplate.markdown}\n` }],
      },
    });
    expect(settings.status).toBe(200);

    await getDb()
      .update(files)
      .set({ createdAt: sql`now() - interval '2 days'` });
    const before = await getDb().select().from(files);
    const unused = before.find((row) => row.name === "unused.png")!;
    expect(await pruneUnusedUploads(getDb())).toBe(1);
    const kept = await getDb().select({ name: files.name }).from(files).orderBy(asc(files.name));
    expect(kept.map((row) => row.name)).toEqual([
      "change-set.png",
      "comment.png",
      "description.png",
      "draft.png",
      "item.png",
      "page.png",
      "template.png",
    ]);
    expect(existsSync(path.join(config().FILES_DIR, unused.storageKey))).toBe(false);
    const draftFile = before.find((row) => row.name === "draft.png")!;
    expect(existsSync(path.join(config().FILES_DIR, draftFile.storageKey))).toBe(true);
  });

  it("are found without reading pages, revisions or change sets", async () => {
    const space = await createSpace({ slug: "it" });
    // 300 pages with a revision each, 100 KB apiece, and 500 old uploads nothing mentions.
    await getDb().execute(sql`
      insert into handbook_pages (space_id, path, revision, title, markdown)
      select ${space.id}, 'page-' || n, 1, 'Page ' || n,
        (select string_agg(md5(n || '-' || g), ' ') from generate_series(1, 3000) g)
      from generate_series(1, 300) n`);
    await getDb().execute(sql`
      insert into handbook_page_revisions (page_id, number, kind, path, title, markdown, via)
      select id, 1, 'save', path, title, markdown, 'web' from handbook_pages`);
    await getDb().execute(sql`
      insert into handbook_files (space_id, name, content_type, size, storage_key, created_at)
      select ${space.id}, 'old.png', 'image/png', 3, substr(md5(n::text), 1, 2) || '/' || gen_random_uuid(),
        now() - interval '2 days'
      from generate_series(1, 500) n`);
    const start = performance.now();
    expect(await pruneUnusedUploads(getDb())).toBe(500);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("uploads", () => {
  beforeEach(resetDatabase);

  const upload = async (userId: string, space: string, name: string, bytes: Uint8Array) => {
    const form = new FormData();
    form.append("file", new File([bytes.slice()], name, { type: "application/pdf" }));
    return request("POST", `/api/v1/handbook/spaces/${space}/files`, { userId, form });
  };

  it("take files up to MAX_UPLOAD_MB, beyond the API's limit for JSON", async () => {
    const editor = await createUser();
    await createSpace({ slug: "it", members: { [editor.id]: "editor" } });
    const big = await upload(editor.id, "it", "guide.pdf", new Uint8Array(3 * 1024 * 1024).fill(7));
    expect(big.status).toBe(201);
    expect(big.body.size).toBe(3 * 1024 * 1024);
    const tooBig = await upload(
      editor.id,
      "it",
      "huge.pdf",
      new Uint8Array((config().MAX_UPLOAD_MB + 2) * 1024 * 1024),
    );
    expect(tooBig.status).toBe(413);
  });

  it("leave the API's limit for JSON as it is, even for JSON sent as multipart", async () => {
    const editor = await createUser();
    await createSpace({ slug: "it", members: { [editor.id]: "editor" } });
    const body = { title: "Big", body: "x".repeat(600 * 1024) };
    const send = (headers: Record<string, string> = {}) =>
      request("POST", "/api/v1/handbook/spaces/it/pages", { userId: editor.id, body, headers });
    expect((await send()).status).toBe(413);
    const labelled = await send({ "content-type": "multipart/form-data; boundary=x" });
    expect(labelled.status).toBe(400);
    expect(labelled.body.error.message).toBe("Send the body as JSON");
  });

  it("are not read before the sign-in is checked: nobody else fills the server's memory", async () => {
    await createSpace({ slug: "it" });
    let chunks = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks += 1;
        if (chunks > 100) controller.close();
        else controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    // Without a Content-Length, the size limit has to read the body to count it.
    const response = await testApp().request("/api/v1/handbook/spaces/it/files", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "multipart/form-data; boundary=x" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(401);
    expect(chunks).toBeLessThan(5);
  });

  it("stay with the readers of their space: no download, and no export through another space", async () => {
    const insider = await createUser();
    const reader = await createUser();
    const office = await createTeam("Office", [insider.id]);
    const open = await createSpace({ slug: "it", members: { [insider.id]: "editor" } });
    await createSpace({ slug: "office", teams: [office.id] });
    const secret = await upload(
      insider.id,
      "office",
      "salaries.pdf",
      new TextEncoder().encode("%PDF secret"),
    );
    expect(secret.status).toBe(201);
    // Someone who reads both spaces links the team's upload from a page for everyone.
    await createPage(open, { title: "Links", body: `${secret.body.markdown}\n` });

    expect((await request("GET", secret.body.url, { userId: reader.id })).status).toBe(404);
    expect((await request("GET", secret.body.url, { userId: insider.id })).status).toBe(200);
    const exported = async (userId: string) => {
      const response = await testApp().request("/api/v1/handbook/spaces/it/export", {
        headers: { "x-test-user": userId },
      });
      expect(response.status).toBe(200);
      return Object.keys(unzipSync(new Uint8Array(await response.arrayBuffer()))).sort();
    };
    expect(await exported(reader.id)).toEqual(["_space.yaml", "links.md"]);
    expect(await exported(insider.id)).toEqual(["_space.yaml", "links.md"]);
  });
});
