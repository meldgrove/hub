import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, type Tx } from "../../../db/client";
import { pageRevisions, pages, spaces } from "../schema";
import type { Principal } from "../principal";
import { spaceContext } from "../spaces/access";
import { updateSpace } from "../spaces/service";
import { createPage, createSpace, createUser, request, resetDatabase } from "../../../test/handbook";
import { blockedOrDone, heldTransaction, settle } from "../../../test/concurrency";
import {
  createLivePage,
  deleteLivePage,
  lockPage,
  lockSpaceForWrite,
  moveLivePage,
  restoreDeletedPage,
  saveLivePage,
} from "./core";

vi.mock("../../../auth/resolve", () => import("../../../test/resolve-mock"));

/**
 * Writes that race each other, in a fixed order: the first transaction
 * holds its locks until the second one waits for them (or finished, when
 * nothing stopped it), then commits.
 */

const author = { userId: null, via: "web" as const, clientName: null };
const file = (title: string) => `---\ntitle: ${title}\n---\n`;

type Space = Awaited<ReturnType<typeof createSpace>>;

const create = (tx: Tx, space: Space, parentPath: string, slug: string) =>
  createLivePage(tx, { space, parentPath, slug, markdown: file(slug), author });

async function move(tx: Tx, space: Space, pageId: string, newPath: string) {
  const page = await lockPage(tx, pageId);
  return moveLivePage(tx, { space, page, newPath, author });
}

async function trash(tx: Tx, space: Space, pageId: string) {
  const page = await lockPage(tx, pageId);
  await deleteLivePage(tx, { space, page, author });
}

async function restore(tx: Tx, space: Space, pageId: string) {
  const page = await lockPage(tx, pageId, { deleted: true });
  return restoreDeletedPage(tx, { space, page, author });
}

/** Runs `first` and holds it open while `second` starts; then commits `first`. */
async function race<A, B>(first: (tx: Tx) => Promise<A>, second: (tx: Tx) => Promise<B>) {
  const held = heldTransaction(first);
  await held.ready;
  const next = settle(getDb().transaction(second));
  const waited = await blockedOrDone(next);
  await held.commit();
  expect(waited).toBe("blocked");
  return next;
}

async function pageAt(id: string) {
  const [row] = await getDb().select().from(pages).where(eq(pages.id, id));
  return row!;
}

describe("page core races", () => {
  beforeEach(resetDatabase);

  it("moves a sub-page created while its parent moves along with it", async () => {
    const space = await createSpace();
    const a = await createPage(space, { title: "A", slug: "a" });
    const held = heldTransaction((tx) => create(tx, space, "a", "new"));
    await held.ready;
    const moving = settle(getDb().transaction((tx) => move(tx, space, a.id, "z")));
    const waited = await blockedOrDone(moving);
    const created = await held.commit();
    expect(waited).toBe("blocked");
    expect((await moving).ok).toBe(true);
    expect(await pageAt(created.id)).toMatchObject({ path: "z/new", parentId: a.id });
  });

  it("moves a page created two levels below a page that moves", async () => {
    const space = await createSpace();
    const a = await createPage(space, { title: "A", slug: "a" });
    await createPage(space, { title: "B", parentPath: "a", slug: "b" });
    const held = heldTransaction((tx) => create(tx, space, "a/b", "new"));
    await held.ready;
    const moving = settle(getDb().transaction((tx) => move(tx, space, a.id, "z")));
    const waited = await blockedOrDone(moving);
    const created = await held.commit();
    expect(waited).toBe("blocked");
    expect((await moving).ok).toBe(true);
    expect((await pageAt(created.id)).path).toBe("z/b/new");
  });

  it("refuses a sub-page below a page that moved meanwhile", async () => {
    const space = await createSpace();
    const a = await createPage(space, { title: "A", slug: "a" });
    const result = await race(
      (tx) => move(tx, space, a.id, "z"),
      (tx) => create(tx, space, "a", "new"),
    );
    expect(result).toMatchObject({ ok: false, error: { status: 422 } });
    expect((await getDb().select().from(pages)).map((row) => row.path)).toEqual(["z"]);
  });

  it("refuses to delete a page that got a sub-page meanwhile", async () => {
    const space = await createSpace();
    const a = await createPage(space, { title: "A", slug: "a" });
    const result = await race(
      (tx) => create(tx, space, "a", "new"),
      (tx) => trash(tx, space, a.id),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "has_children" } });
    expect((await pageAt(a.id)).deletedAt).toBeNull();
  });

  it("refuses to move a page below a page deleted meanwhile", async () => {
    const space = await createSpace();
    const a = await createPage(space, { title: "A", slug: "a" });
    const x = await createPage(space, { title: "X", slug: "x" });
    const result = await race(
      (tx) => trash(tx, space, a.id),
      (tx) => move(tx, space, x.id, "a/x"),
    );
    expect(result).toMatchObject({ ok: false, error: { status: 422 } });
    expect((await pageAt(x.id)).path).toBe("x");
  });

  it("refuses to restore a page below a page that moved meanwhile", async () => {
    const space = await createSpace();
    const a = await createPage(space, { title: "A", slug: "a" });
    const child = await createPage(space, { title: "C", parentPath: "a", slug: "c" });
    await getDb().transaction((tx) => trash(tx, space, child.id));
    const result = await race(
      (tx) => move(tx, space, a.id, "z"),
      (tx) => restore(tx, space, child.id),
    );
    expect(result).toMatchObject({ ok: false, error: { status: 422 } });
    expect((await pageAt(child.id)).deletedAt).not.toBeNull();
  });

  describe("with a version readers have read", () => {
    const text = async (tx: Tx, space: Space, pageId: string, body: string) => {
      await lockSpaceForWrite(tx, space.id);
      const page = await lockPage(tx, pageId);
      const markdown = `${file(page.title)}\n${body}\n`;
      return saveLivePage(tx, { space, page, markdown, baseRevision: page.revision, author });
    };
    const published = async (pageId: string) =>
      (
        await getDb()
          .select({ number: pageRevisions.number, published: pageRevisions.published })
          .from(pageRevisions)
          .where(eq(pageRevisions.pageId, pageId))
          .orderBy(pageRevisions.number)
      ).map((row) => row.published);

    it("keeps it on record when another write in the space is rolled back meanwhile", async () => {
      const space = await createSpace();
      const x = await createPage(space, { title: "X", slug: "x" });
      const y = await createPage(space, { title: "Y", slug: "y" });
      const held = heldTransaction((tx) => text(tx, space, x.id, "Two."));
      await held.ready;
      const saving = settle(getDb().transaction((tx) => text(tx, space, y.id, "Two.")));
      expect(await blockedOrDone(saving)).toBe("blocked");
      await held.rollBack();
      expect((await saving).ok).toBe(true);
      // The newest version is on record with the next write.
      expect(await published(y.id)).toEqual([true, false]);
    });

    it("lets nobody save a page in the middle of a write to several", async () => {
      const editor = await createUser();
      const space = await createSpace({ members: { [editor.id]: "editor" } });
      const x = await createPage(space, { title: "X", slug: "x" });
      const y = await createPage(space, { title: "Y", slug: "y", body: "One.\n" });
      const halfway = Promise.withResolvers<void>();
      const goOn = Promise.withResolvers<void>();
      const held = heldTransaction(async (tx) => {
        await text(tx, space, x.id, "Two.");
        halfway.resolve();
        await goOn.promise;
        await text(tx, space, y.id, "One.\n\nBy the first.");
      });
      await halfway.promise;
      const saving = request("PUT", `/api/v1/handbook/pages/${y.id}`, {
        userId: editor.id,
        body: { markdown: y.markdown.replace("One.", "One more."), baseRevision: 1 },
      });
      expect(await blockedOrDone(saving)).toBe("blocked");
      // The editor waits for the space, not with a lock on the page: the first writer gets it.
      goOn.resolve();
      await held.ready;
      await held.commit();
      expect((await saving).body).toMatchObject({ revision: 3 });
      expect(await published(y.id)).toEqual([true, true, false]);
    });
  });

  describe("with a property that goes away", () => {
    const team = {
      key: "team",
      label: "Team",
      type: "select" as const,
      options: ["it"],
      required: false,
      help: "",
    };
    const withTeam = "---\ntitle: Doc\nteam: it\n---\n";

    async function setup() {
      const user = await createUser();
      const space = await createSpace({ properties: [team], members: { [user.id]: "owner" } });
      const page = await createPage(space, { title: "Doc" });
      const owner: Principal = {
        kind: "user",
        id: user.id,
        email: user.email,
        name: user.name,
        isAdmin: false,
        channel: "web",
        agent: false,
        clientName: null,
      };
      return { space, page, owner };
    }

    const save = async (tx: Tx, space: Space, pageId: string) =>
      saveLivePage(tx, {
        space,
        page: await lockPage(tx, pageId),
        markdown: withTeam,
        baseRevision: 1,
        author,
      });

    it("refuses the change while a save that uses it is not done", async () => {
      const { space, page, owner } = await setup();
      const held = heldTransaction((tx) => save(tx, space, page.id));
      await held.ready;
      const context = await spaceContext(getDb(), owner, space);
      const updating = settle(updateSpace(getDb(), owner, context, { properties: [] }));
      const waited = await blockedOrDone(updating);
      await held.commit();
      expect(waited).toBe("blocked");
      expect(await updating).toMatchObject({ ok: false, error: { status: 422 } });
      const [after] = await getDb().select().from(spaces).where(eq(spaces.id, space.id));
      expect(after?.properties).toEqual([team]);
    });

    it("checks a save against the properties as they are when it is done", async () => {
      const { space, page } = await setup();
      // `space` is the row as a request read it before the change.
      const result = await race(
        (tx) => tx.update(spaces).set({ properties: [] }).where(eq(spaces.id, space.id)),
        (tx) => save(tx, space, page.id),
      );
      expect(result).toMatchObject({ ok: false, error: { status: 422 } });
      expect((await pageAt(page.id)).revision).toBe(1);
    });

    it("keeps a page in the trash that no longer fits the space", async () => {
      const { space, page } = await setup();
      await getDb().transaction((tx) => save(tx, space, page.id));
      await getDb().transaction((tx) => trash(tx, space, page.id));
      // The property went away while the page was in the trash (only live pages are checked then).
      await getDb().update(spaces).set({ properties: [] }).where(eq(spaces.id, space.id));
      const result = await settle(getDb().transaction((tx) => restore(tx, space, page.id)));
      expect(result).toMatchObject({ ok: false, error: { status: 422 } });
      expect((await pageAt(page.id)).deletedAt).not.toBeNull();
    });
  });
});
