import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { unzipSync } from "fflate";
import { spaceAbilities, type SpaceRole } from "@hub/shared/handbook/roles";
import { getDb, type DbOrTx } from "../../../db/client";
import { migrationsFolder } from "../../../db/migrate";
import { changeSetItems, changeSets, pages, spaces } from "../schema";
import { fetchAsApp } from "../client";
import type { Principal } from "../principal";
import { deleteLivePage, lockPage, type PageRow } from "../pages/core";
import {
  createPage,
  agentOf,
  createSpace,
  createTeam,
  createToken,
  createUser,
  mergeChangeSet,
  request,
  resetDatabase,
  testApp,
} from "../../../test/handbook";
import { spaceContext } from "./access";
import { listSpaces, spaceView } from "./service";
import { spaceVisibility, visibilityOf, type Visibility } from "./visibility";

vi.mock("../../../auth/resolve", () => import("../../../test/resolve-mock"));

const file = (title: string, body = "", extra = "") => `---\ntitle: ${title}\n${extra}---\n\n${body}`;

type SpaceRow = typeof spaces.$inferSelect;

function person(
  user: { id: string; email: string; name: string; role: string | null },
  agent = false,
): Principal {
  return {
    kind: "user",
    id: user.id,
    email: user.email,
    name: user.name,
    isAdmin: user.role === "admin",
    channel: agent ? "mcp" : "web",
    agent,
    clientName: agent ? "Test agent" : null,
  };
}

/** The rule as `spaceAbilities` states it, from the roles this test gave out. */
function seesDraftsBySpaceAbilities(
  principal: Principal,
  role: SpaceRole | null,
  archived: boolean,
): boolean {
  return spaceAbilities({ isAdmin: principal.isAdmin, role, agent: principal.agent, archived }).seeDrafts;
}

async function trash(page: PageRow, space: SpaceRow) {
  await getDb().transaction(async (tx) => {
    const locked = await lockPage(tx, page.id);
    await deleteLivePage(tx, { space, page: locked, author: { userId: null, via: "web", clientName: null } });
  });
}

async function ids(db: DbOrTx, condition: ReturnType<Visibility["livePages"]>) {
  const rows = await db.select({ id: pages.id }).from(pages).where(condition);
  return new Set(rows.map((row) => row.id));
}

describe("page visibility", () => {
  beforeEach(resetDatabase);

  /**
   * Spaces: an active one, an archived one (same members), another active
   * one, and one only for a team (and its owner). Each has an active, a deprecated and a draft page, two pages below
   * the draft and one below the active page, and a draft, an active page and
   * a page below the draft in the trash. Each has change sets that change a
   * draft, a page below it, add or move a page below it, and two that touch
   * only pages everyone sees.
   */
  async function world() {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    const editor = await createUser();
    const otherEditor = await createUser();
    const reader = await createUser();
    const teammate = await createUser();
    const office = await createTeam("Office", [teammate.id]);
    const main = await createSpace({ slug: "main", members: { [owner.id]: "owner", [editor.id]: "editor" } });
    const archived = await createSpace({
      slug: "old",
      members: { [owner.id]: "owner", [editor.id]: "editor" },
    });
    const other = await createSpace({ slug: "other", members: { [otherEditor.id]: "editor" } });
    const teamOnly = await createSpace({
      slug: "office",
      teams: [office.id],
      members: { [owner.id]: "owner" },
    });
    const roles = new Map<string, Map<string, SpaceRole>>([
      [
        owner.id,
        new Map([
          [main.id, "owner" as const],
          [archived.id, "owner" as const],
          [teamOnly.id, "owner" as const],
        ]),
      ],
      [
        editor.id,
        new Map([
          [main.id, "editor" as const],
          [archived.id, "editor" as const],
        ]),
      ],
      [otherEditor.id, new Map([[other.id, "editor" as const]])],
    ]);

    /** `belowDraft`: a draft is one of its ancestors. */
    type Fixture = { page: PageRow; space: SpaceRow; status: string; live: boolean; belowDraft: boolean };
    const fixtures: Fixture[] = [];
    /** `hidden`: only for those who see drafts. */
    const changeSetFixtures: { id: string; space: SpaceRow; title: string; hidden: boolean }[] = [];
    for (const space of [main, archived, other, teamOnly]) {
      const add = async (
        title: string,
        status: string,
        options: { parent?: PageRow; live?: boolean; belowDraft?: boolean } = {},
      ) => {
        const page = await createPage(space, {
          title,
          parentPath: options.parent?.path ?? null,
          markdown: file(title, "Text.\n", `status: ${status}\n`),
        });
        if (options.live === false) await trash(page, space);
        const fixture = {
          page,
          space,
          status,
          live: options.live ?? true,
          belowDraft: options.belowDraft ?? false,
        };
        fixtures.push(fixture);
        return page;
      };
      const active = await add("active page", "active");
      await add("deprecated page", "deprecated");
      const draft = await add("draft page", "draft");
      const below = await add("below draft", "active", { parent: draft, belowDraft: true });
      await add("further below draft", "deprecated", { parent: below, belowDraft: true });
      const belowActive = await add("below active", "active", { parent: active });
      await add("trashed active", "active", { live: false });
      await add("trashed draft", "draft", { live: false });
      await add("trashed below draft", "active", { parent: draft, live: false, belowDraft: true });

      const changeSet = async (title: string, hidden: boolean, item: { page?: PageRow; path: string }) => {
        const [row] = await getDb()
          .insert(changeSets)
          .values({ spaceId: space.id, title, authorId: reader.id, channel: "web" })
          .returning();
        await getDb()
          .insert(changeSetItems)
          .values({
            changeSetId: row!.id,
            pageId: item.page?.id ?? randomUUID(),
            action: item.page ? "update" : "create",
            path: item.path,
            baseRevision: item.page?.revision ?? null,
            markdown: item.page?.markdown ?? file("new page"),
          });
        changeSetFixtures.push({ id: row!.id, space, title, hidden });
      };
      await changeSet("Change the active page", false, { page: active, path: active.path });
      await changeSet("Add a page below the active page", false, { path: `${active.path}/new-page` });
      await changeSet("Change the draft", true, { page: draft, path: draft.path });
      await changeSet("Change a page below the draft", true, { page: below, path: below.path });
      await changeSet("Add a page below the draft", true, { path: `${below.path}/new-page` });
      await changeSet("Move a page below the draft", true, {
        page: belowActive,
        path: `${draft.path}/moved`,
      });
    }
    await getDb().update(spaces).set({ archivedAt: new Date() }).where(eq(spaces.id, archived.id));
    const spacesNow = await getDb().select().from(spaces);
    const fresh = (space: SpaceRow) => spacesNow.find((row) => row.id === space.id)!;

    const principals: [string, Principal][] = [
      ["admin", person(admin)],
      ["admin's agent", person(admin, true)],
      ["owner", person(owner)],
      ["editor", person(editor)],
      ["editor's agent", person(editor, true)],
      ["editor of another space", person(otherEditor)],
      ["reader", person(reader)],
      ["reader's agent", person(reader, true)],
      ["teammate", person(teammate)],
      ["teammate's agent", person(teammate, true)],
    ];
    const roleOf = (principal: Principal, space: SpaceRow) => roles.get(principal.id)?.get(space.id) ?? null;
    /** Spaces for everyone; the team's space for its people and its owner (admins included, no more). */
    const readsSpace = (principal: Principal, space: SpaceRow) =>
      space.id !== teamOnly.id || principal.id === teammate.id || roleOf(principal, space) !== null;
    const seesDrafts = (principal: Principal, space: SpaceRow) =>
      readsSpace(principal, space) &&
      seesDraftsBySpaceAbilities(principal, roleOf(principal, space), fresh(space).archivedAt !== null);
    /** The principal may see the page (by its space, status and ancestors), live or in the trash. */
    const mayRead = (principal: Principal, fixture: Fixture) =>
      readsSpace(principal, fixture.space) &&
      ((fixture.status !== "draft" && !fixture.belowDraft) || seesDrafts(principal, fixture.space));
    /** The principal sees the page among the live pages. */
    const seesPage = (principal: Principal, fixture: Fixture) => fixture.live && mayRead(principal, fixture);
    const seesChangeSet = (principal: Principal, changeSet: (typeof changeSetFixtures)[number]) =>
      readsSpace(principal, changeSet.space) && (!changeSet.hidden || seesDrafts(principal, changeSet.space));
    return {
      spaces: [main, archived, other, teamOnly].map(fresh),
      fixtures: fixtures.map((fixture) => ({ ...fixture, space: fresh(fixture.space) })),
      changeSetFixtures,
      principals,
      readsSpace,
      seesDrafts,
      mayRead,
      seesPage,
      seesChangeSet,
    };
  }

  it("matches spaceAbilities and the access of each space for every principal, role and page status", async () => {
    const {
      spaces: allSpaces,
      fixtures,
      changeSetFixtures,
      principals,
      readsSpace,
      seesDrafts,
      mayRead,
      seesPage,
      seesChangeSet,
    } = await world();
    const db = getDb();
    for (const [name, principal] of principals) {
      const visible = (fixture: (typeof fixtures)[number]) => seesPage(principal, fixture);
      const expected = new Set(fixtures.filter(visible).map((fixture) => fixture.page.id));
      const everywhere = await visibilityOf(db, principal);

      // Lists across spaces, through the pages table and through an alias.
      expect(await ids(db, everywhere.livePages()), name).toEqual(expected);
      const aliased = await db.execute<{ id: string }>(
        sql`select p.id from handbook_pages p where ${everywhere.livePages({
          spaceId: sql`p.space_id`,
          status: sql`p.status`,
          deletedAt: sql`p.deleted_at`,
          path: sql`p.path`,
        })}`,
      );
      expect(new Set(aliased.rows.map((row) => row.id)), name).toEqual(expected);

      for (const space of allSpaces) {
        const sees = seesDrafts(principal, space);
        const here = `${name} in ${space.slug}`;
        expect(everywhere.readsSpace(space.id), here).toBe(readsSpace(principal, space));
        if (!readsSpace(principal, space)) {
          // A space they may not read: it does not exist for them.
          await expect(spaceContext(db, principal, space), here).rejects.toThrow("No such space");
          expect(await ids(db, and(eq(pages.spaceId, space.id), everywhere.trashedPages())!), here).toEqual(
            new Set(),
          );
          expect(everywhere.seesDrafts(space.id), here).toBe(false);
          for (const fixture of fixtures.filter((candidate) => candidate.space.id === space.id)) {
            expect(await everywhere.canSeePage(db, fixture.page), here).toBe(false);
            expect(await everywhere.canSeePath(db, space.id, `${fixture.page.path}/new`), here).toBe(false);
          }
          for (const changeSet of changeSetFixtures.filter((candidate) => candidate.space.id === space.id)) {
            expect(await everywhere.canSeeChangeSet(db, { id: changeSet.id, spaceId: space.id }), here).toBe(
              false,
            );
          }
          continue;
        }
        const inSpace = spaceVisibility(await spaceContext(db, principal, space));
        const expectedHere = new Set(
          fixtures
            .filter((fixture) => fixture.space.id === space.id && visible(fixture))
            .map((f) => f.page.id),
        );
        // Lists within one space.
        expect(await ids(db, and(eq(pages.spaceId, space.id), inSpace.livePages())!), name).toEqual(
          expectedHere,
        );
        // The trash of the space.
        const expectedTrash = new Set(
          fixtures
            .filter((fixture) => fixture.space.id === space.id && !fixture.live && sees)
            .map((fixture) => fixture.page.id),
        );
        for (const visibility of [everywhere, inSpace]) {
          expect(await ids(db, and(eq(pages.spaceId, space.id), visibility.trashedPages())!), name).toEqual(
            expectedTrash,
          );
        }
        for (const visibility of [everywhere, inSpace]) {
          expect(visibility.seesDrafts(space.id), `${name} in ${space.slug}`).toBe(sees);
          expect(visibility.seesTrash(space.id), `${name} in ${space.slug}`).toBe(sees);
        }
        // Single reads (live or in the trash: the status and the ancestors decide).
        for (const fixture of fixtures.filter((candidate) => candidate.space.id === space.id)) {
          const may = mayRead(principal, fixture);
          const what = `${name}: ${fixture.page.title}`;
          expect(await everywhere.canSeePage(db, fixture.page), what).toBe(may);
          expect(await inSpace.canSeePage(db, fixture.page), what).toBe(may);
          if (may) await expect(inSpace.assertPage(db, fixture.page), what).resolves.toBeUndefined();
          else await expect(inSpace.assertPage(db, fixture.page), what).rejects.toThrow("No such page");
          // A page below it (a change set adds or moves one there): live drafts hide it.
          const below = `${fixture.page.path}/new`;
          const draftAbove = (fixture.live && fixture.status === "draft") || fixture.belowDraft;
          expect(await everywhere.canSeePath(db, space.id, below), `${what}/new`).toBe(!draftAbove || sees);
          expect(await inSpace.canSeePath(db, space.id, below), `${what}/new`).toBe(!draftAbove || sees);
        }
        // One change set at a time.
        for (const changeSet of changeSetFixtures.filter((candidate) => candidate.space.id === space.id)) {
          const may = seesChangeSet(principal, changeSet);
          const row = { id: changeSet.id, spaceId: space.id };
          expect(await inSpace.canSeeChangeSet(db, row), `${name}: ${changeSet.title}`).toBe(may);
          expect(await everywhere.canSeeChangeSet(db, row), `${name}: ${changeSet.title}`).toBe(may);
        }
      }

      // Change set lists across spaces.
      const listed = await db.select({ id: changeSets.id }).from(changeSets).where(everywhere.changeSets());
      const expectedChangeSets = changeSetFixtures
        .filter((changeSet) => seesChangeSet(principal, changeSet))
        .map((changeSet) => changeSet.id);
      expect(new Set(listed.map((row) => row.id)), name).toEqual(new Set(expectedChangeSets));
    }
  });

  it("counts and dates spaces by the pages and change sets the viewer sees", async () => {
    const {
      spaces: allSpaces,
      fixtures,
      changeSetFixtures,
      principals,
      readsSpace,
      seesDrafts,
      seesPage,
      seesChangeSet,
    } = await world();
    const db = getDb();
    // Pages everyone sees changed long ago; the others (drafts, the trash)
    // recently, so counting one of them would show in the date.
    const hour = 3_600_000;
    const start = Date.parse("2026-01-01T00:00:00.000Z");
    const changedAt = new Map(
      fixtures.map((fixture, index) => [
        fixture.page.id,
        start +
          (fixture.live && fixture.status !== "draft" && !fixture.belowDraft ? 0 : 1000 * hour) +
          index * hour,
      ]),
    );
    for (const [id, at] of changedAt) {
      await db
        .update(pages)
        .set({ updatedAt: new Date(at) })
        .where(eq(pages.id, id));
    }
    await db.update(spaces).set({ updatedAt: new Date(start - hour) });

    for (const [name, principal] of principals) {
      const expected = (space: SpaceRow) => {
        const here = fixtures.filter((fixture) => fixture.space.id === space.id);
        const live = here.filter((fixture) => seesPage(principal, fixture));
        // The trash is for those who see drafts (seesTrash).
        const trashed = here.filter((fixture) => !fixture.live && seesDrafts(principal, space));
        const times = [...live, ...trashed].map((fixture) => changedAt.get(fixture.page.id)!);
        return {
          pageCount: live.length,
          updatedAt: new Date(Math.max(start - hour, ...times)).toISOString(),
          openChangeSets: changeSetFixtures.filter(
            (changeSet) => changeSet.space.id === space.id && seesChangeSet(principal, changeSet),
          ).length,
        };
      };
      // GET /spaces
      const listed = await listSpaces(db, principal, "include");
      // Archived spaces are listed for admins in the web app only.
      const listedSpaces = allSpaces.filter(
        (space) =>
          readsSpace(principal, space) &&
          (space.archivedAt === null || (principal.isAdmin && !principal.agent)),
      );
      expect(new Set(listed.map((summary) => summary.id)), name).toEqual(
        new Set(listedSpaces.map((space) => space.id)),
      );
      for (const summary of listed) {
        const space = allSpaces.find((candidate) => candidate.id === summary.id)!;
        const { pageCount, updatedAt } = expected(space);
        expect(
          { pageCount: summary.pageCount, updatedAt: summary.updatedAt },
          `${name}: ${space.slug}`,
        ).toEqual({
          pageCount,
          updatedAt,
        });
      }
      // GET /spaces/:space
      for (const space of allSpaces.filter((candidate) => readsSpace(principal, candidate))) {
        const view = await spaceView(db, principal, await spaceContext(db, principal, space));
        expect(
          { pageCount: view.pageCount, updatedAt: view.updatedAt, openChangeSets: view.openChangeSets },
          `${name}: ${space.slug}`,
        ).toEqual(expected(space));
      }
    }
  });
});

describe("read paths hide drafts from those who may not see them", () => {
  beforeEach(resetDatabase);

  async function setup() {
    const editor = await createUser({ name: "Eddie Editor" });
    const otherEditor = await createUser({ name: "Otto Other" });
    const reader = await createUser({ name: "Rita Reader" });
    const admin = await createUser({ name: "Ada Admin", isAdmin: true });
    const it = await createSpace({ slug: "it", name: "IT", members: { [editor.id]: "editor" } });
    const hr = await createSpace({ slug: "hr", name: "HR", members: { [otherEditor.id]: "editor" } });
    const laptop = await createPage(it, {
      title: "Laptop",
      markdown: file("Laptop", "Hello.\n", "tags: [hardware]\n"),
    });
    const plan = await createPage(it, {
      title: "Plan",
      markdown: file("Plan", "See [the laptop](laptop).\n", "status: draft\ntags: [hardware, secret]\n"),
    });
    const belowPlan = await createPage(it, {
      title: "Below plan",
      parentPath: "plan",
      markdown: file("Below plan", "Hidden with the draft above it.\n"),
    });
    await createPage(hr, {
      title: "Hiring",
      markdown: file("Hiring", "Needs [a laptop](/handbook/it/laptop).\n", "status: draft\ntags: [secret]\n"),
    });
    await createPage(hr, {
      title: "Holidays",
      markdown: file("Holidays", "Bring [a laptop](/s/it/laptop).\n", "tags: [time-off]\n"),
    });
    const editorAgent = await createToken(editor.id);
    return {
      editor,
      otherEditor,
      reader,
      admin,
      itSpace: it,
      laptop,
      plan,
      belowPlan,
      editorAgent,
    };
  }

  type Viewer = { userId?: string; token?: string };

  it("backlinks show only pages the viewer may see, across spaces", async () => {
    const { editor, otherEditor, reader, admin, laptop, editorAgent } = await setup();
    const backlinks = async (viewer: Viewer) => {
      const view = await request("GET", `/api/v1/handbook/pages/${laptop.id}`, viewer);
      return view.body.backlinks.map((link: { title: string }) => link.title).sort();
    };
    expect(await backlinks({ userId: reader.id })).toEqual(["Holidays"]);
    // Editors of the page's space do not see drafts of another space, and the reverse.
    expect(await backlinks({ userId: editor.id })).toEqual(["Holidays", "Plan"]);
    expect(await backlinks({ token: editorAgent })).toEqual(["Holidays", "Plan"]);
    expect(await backlinks({ userId: otherEditor.id })).toEqual(["Hiring", "Holidays"]);
    // Admins see drafts only where they are owners or editors.
    expect(await backlinks({ userId: admin.id })).toEqual(["Holidays"]);
  });

  it("tags and tag pages count and list only visible pages", async () => {
    const { editor, otherEditor, reader, admin } = await setup();
    const tags = async (viewer: Viewer) => (await request("GET", "/api/v1/handbook/tags", viewer)).body.items;
    const tagged = async (tag: string, viewer: Viewer) =>
      (await request("GET", `/api/v1/handbook/tags/${tag}/pages`, viewer)).body.items
        .map((page: { title: string }) => page.title)
        .sort();
    const readerTags = [
      { tag: "hardware", count: 1 },
      { tag: "time-off", count: 1 },
    ];
    expect(await tags({ userId: reader.id })).toEqual(readerTags);
    expect(await tags({ userId: editor.id })).toEqual([
      { tag: "hardware", count: 2 },
      { tag: "secret", count: 1 },
      { tag: "time-off", count: 1 },
    ]);
    expect(await tags({ userId: admin.id })).toEqual(readerTags);
    expect(await tagged("secret", { userId: reader.id })).toEqual([]);
    expect(await tagged("secret", { userId: editor.id })).toEqual(["Plan"]);
    expect(await tagged("secret", { userId: otherEditor.id })).toEqual(["Hiring"]);
    expect(await tagged("secret", { userId: admin.id })).toEqual([]);
    expect(await tagged("hardware", { userId: reader.id })).toEqual(["Laptop"]);
  });

  it("exports drafts only to those who see them", async () => {
    const { editor, otherEditor, reader, admin, editorAgent } = await setup();
    const exported = async (viewer: Viewer) => {
      const response = viewer.token
        ? await fetchAsApp(
            await agentOf(viewer.token),
            new Request("http://handbook.internal/handbook/spaces/it/export"),
          )
        : await testApp().request("/api/v1/handbook/spaces/it/export", {
            headers: { "x-test-user": viewer.userId! },
          });
      expect(response.status).toBe(200);
      return Object.keys(unzipSync(new Uint8Array(await response.arrayBuffer())))
        .filter((name) => name.endsWith(".md"))
        .sort();
    };
    const withoutDrafts = ["laptop.md"];
    const withDrafts = ["laptop.md", "plan.md", "plan/below-plan.md"];
    expect(await exported({ userId: reader.id })).toEqual(withoutDrafts);
    expect(await exported({ userId: otherEditor.id })).toEqual(withoutDrafts);
    expect(await exported({ userId: editor.id })).toEqual(withDrafts);
    expect(await exported({ token: editorAgent })).toEqual(withDrafts);
    expect(await exported({ userId: admin.id })).toEqual(withoutDrafts);
  });

  it("children, the recent feed and the history of trashed pages follow the same rule", async () => {
    const { editor, otherEditor, reader, admin, laptop, plan } = await setup();
    await createPage((await getDb().select().from(spaces).where(eq(spaces.slug, "it")))[0]!, {
      title: "Draft child",
      parentPath: "laptop",
      markdown: file("Draft child", "", "status: draft\n"),
    });
    const children = async (userId: string) =>
      (await request("GET", `/api/v1/handbook/pages/${laptop.id}`, { userId })).body.children.map(
        (child: { title: string }) => child.title,
      );
    expect(await children(reader.id)).toEqual([]);
    expect(await children(otherEditor.id)).toEqual([]);
    expect(await children(editor.id)).toEqual(["Draft child"]);

    const recent = async (userId: string) =>
      (await request("GET", "/api/v1/handbook/recent?limit=50", { userId })).body.items
        .map((item: { page: { title: string } }) => item.page.title)
        .sort();
    expect(await recent(reader.id)).toEqual(["Holidays", "Laptop"]);
    expect(await recent(otherEditor.id)).toEqual(["Hiring", "Holidays", "Laptop"]);
    expect(await recent(editor.id)).toEqual(["Below plan", "Draft child", "Holidays", "Laptop", "Plan"]);
    expect(await recent(admin.id)).toEqual(["Holidays", "Laptop"]);

    // A page in the trash: its history only for the space's editors.
    const below = await request("GET", "/api/v1/handbook/spaces/it/pages/by-path?path=plan/below-plan", {
      userId: editor.id,
    });
    expect(
      (await request("DELETE", `/api/v1/handbook/pages/${below.body.id}`, { userId: editor.id })).status,
    ).toBe(204);
    expect(
      (await request("GET", `/api/v1/handbook/pages/${below.body.id}/revisions`, { userId: reader.id }))
        .status,
    ).toBe(404);
    expect(
      (await request("GET", `/api/v1/handbook/pages/${below.body.id}/revisions`, { userId: editor.id }))
        .status,
    ).toBe(200);
    // A draft: 404 for readers on every read.
    for (const path of [`/api/v1/handbook/pages/${plan.id}`, `/api/v1/handbook/pages/${plan.id}/revisions`]) {
      expect((await request("GET", path, { userId: reader.id })).status, path).toBe(404);
      expect((await request("GET", path, { userId: editor.id })).status, path).toBe(200);
    }
  });

  it("keeps a change set's history about drafts from readers after the change is taken out", async () => {
    const { editor, reader, admin, itSpace, laptop, plan } = await setup();
    const printer = await createPage(itSpace, {
      title: "Printer",
      markdown: file("Printer", "Second floor.\n"),
    });
    const created = await request("POST", "/api/v1/handbook/change-sets", {
      userId: editor.id,
      body: { space: "it", title: "Office changes" },
    });
    const number = created.body.number as number;
    const pagesUrl = `/api/v1/handbook/change-sets/${number}/pages`;
    const put = (body: object) => request("PUT", pagesUrl, { userId: editor.id, body });
    expect((await put({ pageId: laptop.id, markdown: file("Laptop", "Now with a dock.\n") })).status).toBe(
      200,
    );
    const reorg = await put({
      path: "reorg",
      markdown: file("Reorg of the Berlin office", "", "status: draft\n"),
    });
    expect(reorg.status).toBe(200);
    expect(
      (await put({ pageId: plan.id, markdown: file("Plan", "Sooner.\n", "status: draft\n") })).status,
    ).toBe(200);
    expect(
      (await put({ pageId: printer.id, markdown: file("Printer swap", "", "status: draft\n") })).status,
    ).toBe(200);
    // Taking the draft changes out leaves a change set readers see.
    const reorgId = reorg.body.items.find((item: { path: string }) => item.path === "reorg").pageId;
    const removed = await request("POST", `${pagesUrl}/${reorgId}/delete`, { userId: editor.id });
    expect(removed.status).toBe(200);
    for (const pageId of [plan.id, printer.id]) {
      expect((await request("DELETE", `${pagesUrl}/${pageId}`, { userId: editor.id })).status).toBe(200);
    }

    const history = async (userId: string) => {
      const detail = await request("GET", `/api/v1/handbook/change-sets/${number}`, { userId });
      expect(detail.status).toBe(200);
      return JSON.stringify(detail.body.events);
    };
    for (const userId of [reader.id, admin.id]) {
      const events = await history(userId);
      expect(events).toContain("Laptop");
      expect(events).not.toContain("Reorg");
      expect(events).not.toContain("Plan");
      expect(events).not.toContain("Printer");
    }
    const events = await history(editor.id);
    expect(events).toContain("Reorg");
    expect(events).toContain("Plan");
    expect(events).toContain("Printer swap");

    // Events from before the column don't tell what was a draft: the migration keeps all about pages from readers.
    await getDb().execute(sql`update handbook_change_set_events set hidden = false`);
    const migration = await readFile(
      path.join(migrationsFolder(), "0033_change_set_hidden_events.sql"),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint").slice(1)) {
      await getDb().execute(sql.raw(statement));
    }
    for (const userId of [reader.id, admin.id]) {
      expect(await history(userId)).not.toMatch(/Laptop|Reorg|Plan|Printer/);
    }
    expect(await history(editor.id)).toContain("Printer swap");
  });

  /** What the viewer reads of a page's old versions: history, one version, recent changes. */
  async function versionsOf(pageId: string, viewer: Viewer) {
    const url = `/api/v1/handbook/pages/${pageId}/revisions`;
    const list = await request("GET", url, viewer);
    expect(list.status).toBe(200);
    const numbers = list.body.items.map((item: { number: number }) => item.number) as number[];
    expect(list.body.total).toBe(numbers.length);
    const recent = await request("GET", "/api/v1/handbook/recent?limit=50", viewer);
    expect(
      recent.body.items
        .filter((item: { page: { id: string } }) => item.page.id === pageId)
        .map((item: { revision: { number: number } }) => item.revision.number)
        .sort((a: number, b: number) => b - a),
    ).toEqual(numbers);
    const read = async (number: number) => await request("GET", `${url}/${number}`, viewer);
    return { numbers, read };
  }

  it("keeps versions saved as a draft from readers after the page is published", async () => {
    const { editor, reader, admin, editorAgent, plan } = await setup();
    const url = `/api/v1/handbook/pages/${plan.id}`;
    const save = async (baseRevision: number, body: string, status = "") => {
      const markdown = file("Plan", body, status && `status: ${status}\n`);
      const saved = await request("PUT", url, { userId: editor.id, body: { markdown, baseRevision } });
      expect(saved.status).toBe(200);
      expect(saved.body.revision).toBe(baseRevision + 1);
    };
    await save(1, "Salaries go up by 5%.\n", "draft");
    // An editor publishes the draft with a change set that takes the numbers out.
    const created = await request("POST", "/api/v1/handbook/change-sets", {
      userId: editor.id,
      body: { space: "it", title: "Publish the plan" },
    });
    const changeSet = `/api/v1/handbook/change-sets/${created.body.number}`;
    const proposed = await request("PUT", `${changeSet}/pages`, {
      userId: editor.id,
      body: { pageId: plan.id, markdown: file("Plan", "Salaries go up.\n"), baseRevision: 2 },
    });
    expect(proposed.status).toBe(200);
    expect((await request("GET", changeSet, { userId: reader.id })).status).toBe(404);
    expect((await mergeChangeSet(created.body.number, { userId: editor.id })).status).toBe(200);
    await save(3, "Salaries go up in May.\n");
    // Back to a draft for a while.
    await save(4, "Salaries go up by 7%.\n", "draft");
    await save(5, "Salaries go up in June.\n");

    const check = async () => {
      for (const viewer of [{ userId: reader.id }, { userId: admin.id }]) {
        const { numbers, read } = await versionsOf(plan.id, viewer);
        expect(numbers).toEqual([6, 4, 3]);
        for (const number of [1, 2, 5]) expect((await read(number)).status).toBe(404);
        // The diff leaves hidden versions out as well.
        expect((await read(3)).body).toMatchObject({ previousMarkdown: null });
        expect((await read(4)).body.previousMarkdown).toContain("Salaries go up.");
        expect((await read(6)).body.previousMarkdown).toContain("in May");
        // The change set that published the page shows no draft as the text before it.
        const view = await request("GET", `${changeSet}/pages/${plan.id}`, viewer);
        expect(view.body).toMatchObject({ base: null, item: { removed: 0 } });
        expect(view.body.proposed).toContain("Salaries go up.");
        expect((await request("GET", changeSet, viewer)).body.items[0].removed).toBe(0);
      }
      for (const viewer of [{ userId: editor.id }, { token: editorAgent }]) {
        const { numbers, read } = await versionsOf(plan.id, viewer);
        expect(numbers).toEqual([6, 5, 4, 3, 2, 1]);
        expect((await read(3)).body.previousMarkdown).toContain("5%");
        const view = await request("GET", `${changeSet}/pages/${plan.id}`, viewer);
        expect(view.body.base).toContain("5%");
      }
    };
    await check();

    // A reader cannot get at a hidden version by suggesting a change to it.
    const own = await request("POST", "/api/v1/handbook/change-sets", {
      userId: reader.id,
      body: { space: "it", title: "Mine" },
    });
    const suggest = (baseRevision: number) =>
      request("PUT", `/api/v1/handbook/change-sets/${own.body.number}/pages`, {
        userId: reader.id,
        body: { pageId: plan.id, markdown: file("Plan", "Salaries go up in July.\n"), baseRevision },
      });
    const refused = await suggest(2);
    expect([refused.status, refused.body.error.code]).toEqual([409, "invalid_revision"]);
    expect((await suggest(4)).status).toBe(200);

    // The migration finds the drafts among versions saved before the column.
    await getDb().execute(sql`update handbook_page_revisions set published = false`);
    const migration = await readFile(
      path.join(migrationsFolder(), "0035_handbook_published_revisions.sql"),
      "utf8",
    );
    await getDb().execute(sql.raw(migration.split("--> statement-breakpoint").at(-1)!));
    await check();
  });

  it("keeps versions saved below a draft from readers, but not those they could read", async () => {
    const { editor, reader, itSpace, plan, belowPlan } = await setup();
    const save = async (
      page: { id: string },
      title: string,
      baseRevision: number,
      body: string,
      extra = "",
    ) => {
      const saved = await request("PUT", `/api/v1/handbook/pages/${page.id}`, {
        userId: editor.id,
        body: { markdown: file(title, body, extra), baseRevision },
      });
      expect(saved.body.revision).toBe(baseRevision + 1);
    };
    const seen = async () => (await versionsOf(belowPlan.id, { userId: reader.id })).numbers;
    await save(belowPlan, "Below plan", 1, "Two.\n");
    // In the trash and back, still below the draft.
    const url = `/api/v1/handbook/pages/${belowPlan.id}`;
    expect((await request("DELETE", url, { userId: editor.id })).status).toBe(204);
    expect((await request("POST", `${url}/restore`, { userId: editor.id })).status).toBe(200);
    // The draft moves with the pages below it: still a draft above them.
    const moved = await request("POST", `/api/v1/handbook/pages/${plan.id}/move`, {
      userId: editor.id,
      body: { parentPath: "laptop", slug: "plan" },
    });
    expect(moved.status).toBe(200);
    await save(plan, "Plan", 2, "Published.\n");
    // The newest version is what readers read now, whenever it was saved.
    expect(await seen()).toEqual([5]);
    // It stays visible as an old one.
    await save(belowPlan, "Below plan", 5, "Six.\n");
    expect(await seen()).toEqual([6, 5]);
    // A page that moves below a draft keeps what readers saw before.
    await createPage(itSpace, { title: "Later", markdown: file("Later", "", "status: draft\n") });
    const away = await request("POST", `${url}/move`, {
      userId: editor.id,
      body: { parentPath: "later", slug: "below-plan" },
    });
    expect(away.status).toBe(200);
    await save(belowPlan, "Below plan", 7, "Eight.\n");
    const back = await request("POST", `${url}/move`, {
      userId: editor.id,
      body: { parentPath: null, slug: "below-plan" },
    });
    expect(back.status).toBe(200);
    expect(await seen()).toEqual([9, 6, 5]);
    expect((await versionsOf(belowPlan.id, { userId: editor.id })).numbers).toHaveLength(9);
  });

  it("keeps texts from readers that a merge takes out, or hides, in the same step", async () => {
    const { editor, reader, itSpace, laptop, plan, belowPlan } = await setup();
    const merge = async (title: string, changes: object[]) => {
      const body = { space: "it", title };
      const created = await request("POST", "/api/v1/handbook/change-sets", { userId: editor.id, body });
      const url = `/api/v1/handbook/change-sets/${created.body.number}/pages`;
      for (const change of changes)
        expect((await request("PUT", url, { userId: editor.id, body: change })).status).toBe(200);
      expect((await mergeChangeSet(created.body.number, { userId: editor.id })).status).toBe(200);
    };
    const readerAgent = await createToken(reader.id);
    const seen = async (pageId: string) => {
      const byApp = await versionsOf(pageId, { token: readerAgent });
      const { numbers, read } = await versionsOf(pageId, { userId: reader.id });
      expect(byApp.numbers).toEqual(numbers);
      return { numbers, newest: (await read(numbers[0]!)).body };
    };

    // Publishes the draft, then takes a text out of the page below it, which was hidden until then.
    await merge("Publish", [
      { pageId: plan.id, markdown: file("Plan", "Open.\n") },
      { pageId: belowPlan.id, markdown: file("Below plan", "Open as well.\n") },
    ]);
    const below = await seen(belowPlan.id);
    expect(below.numbers).toEqual([2]);
    expect(below.newest.previousMarkdown).toBeNull();

    // Changes a page everyone reads and moves it below a draft: nobody could read the change.
    await createPage(itSpace, { title: "Later", markdown: file("Later", "", "status: draft\n") });
    await merge("Hide", [
      { pageId: laptop.id, path: "later/laptop", markdown: file("Laptop", "We sell them all.\n") },
    ]);
    await merge("Show again", [
      { pageId: laptop.id, path: "laptop", markdown: file("Laptop", "We keep them.\n") },
    ]);
    const { numbers, newest } = await seen(laptop.id);
    // 1: before. 2 and 3: changed, then moved below the draft. 4 and 5: changed there, then moved back.
    expect(numbers).toEqual([5, 1]);
    expect(newest.markdown).toContain("We keep them.");
    expect(newest.previousMarkdown).toContain("Hello.");
  });

  it("keeps a deletion and its revert visible to readers of the page", async () => {
    const { editor, reader, laptop } = await setup();
    const created = await request("POST", "/api/v1/handbook/change-sets", {
      userId: reader.id,
      body: { space: "it", title: "No laptops any more" },
    });
    const changeSet = `/api/v1/handbook/change-sets/${created.body.number}`;
    const removed = await request("POST", `${changeSet}/pages/${laptop.id}/delete`, { userId: reader.id });
    expect(removed.status).toBe(200);
    expect((await mergeChangeSet(created.body.number, { userId: editor.id })).status).toBe(200);
    expect((await request("GET", changeSet, { userId: reader.id })).status).toBe(200);
    const reverted = await request("POST", `${changeSet}/revert`, { userId: editor.id });
    expect(reverted.status).toBe(200);
    expect((await request("GET", changeSet, { userId: reader.id })).status).toBe(200);
    expect((await versionsOf(laptop.id, { userId: reader.id })).numbers).toEqual([3, 2, 1]);
  });

  it("shows a change set that took a page out from below a draft, without the text before", async () => {
    const { editor, reader, belowPlan } = await setup();
    const created = await request("POST", "/api/v1/handbook/change-sets", {
      userId: editor.id,
      body: { space: "it", title: "Publish one page" },
    });
    const changeSet = `/api/v1/handbook/change-sets/${created.body.number}`;
    const put = await request("PUT", `${changeSet}/pages`, {
      userId: editor.id,
      body: { pageId: belowPlan.id, path: "open-plan", markdown: file("Open plan", "For everyone.\n") },
    });
    expect(put.status).toBe(200);
    expect((await request("GET", changeSet, { userId: reader.id })).status).toBe(404);
    // The merge saves the file first, still below the draft, then moves the page.
    expect((await mergeChangeSet(created.body.number, { userId: editor.id })).status).toBe(200);
    expect((await versionsOf(belowPlan.id, { userId: reader.id })).numbers).toEqual([3]);
    const view = await request("GET", `${changeSet}/pages/${belowPlan.id}`, { userId: reader.id });
    expect(view.status).toBe(200);
    expect(view.body.base).toBeNull();
    expect(view.body.proposed).toContain("For everyone.");
  });

  it("hides the pages below a draft with it until it is published", async () => {
    const { editor, otherEditor, reader, admin, itSpace, laptop, plan, belowPlan, editorAgent } =
      await setup();
    const deeper = await createPage(itSpace, {
      title: "Deeper",
      parentPath: belowPlan.path,
      markdown: file("Deeper", "Quokka: ask for [a laptop](/s/it/laptop).\n", "tags: [quokkas]\n"),
    });
    const titles = (items: { title: string }[]) => items.map((item) => item.title).sort();
    /** What the viewer learns of the pages below the draft, on every path that lists or reads pages. */
    const look = async (viewer: Viewer) => ({
      tree: titles((await request("GET", "/api/v1/handbook/spaces/it/tree", viewer)).body.items),
      tag: titles((await request("GET", "/api/v1/handbook/tags/quokkas/pages", viewer)).body.items),
      backlinks: titles(
        (await request("GET", `/api/v1/handbook/pages/${laptop.id}`, viewer)).body.backlinks,
      ).filter((title) => title === "Deeper"),
      reads: await Promise.all(
        [
          `/api/v1/handbook/pages/${deeper.id}`,
          `/api/v1/handbook/pages/${deeper.id}/revisions`,
          `/api/v1/handbook/pages/${deeper.id}/revisions/1`,
          "/api/v1/handbook/spaces/it/pages/by-path?path=plan/below-plan/deeper",
        ].map(async (path) => (await request("GET", path, viewer)).status),
      ),
    });
    const hidden = { tree: ["Laptop"], tag: [], backlinks: [], reads: [404, 404, 404, 404] };
    const shown = {
      tree: ["Below plan", "Deeper", "Laptop", "Plan"],
      tag: ["Deeper"],
      backlinks: ["Deeper"],
      reads: [200, 200, 200, 200],
    };
    const readers: Viewer[] = [{ userId: reader.id }, { userId: otherEditor.id }, { userId: admin.id }];
    const editors: Viewer[] = [{ userId: editor.id }, { token: editorAgent }];
    for (const viewer of readers) expect(await look(viewer), JSON.stringify(viewer)).toEqual(hidden);
    for (const viewer of editors) expect(await look(viewer), JSON.stringify(viewer)).toEqual(shown);
    // Editors see the whole path in the breadcrumbs.
    const view = await request("GET", `/api/v1/handbook/pages/${deeper.id}`, { userId: editor.id });
    expect(view.body.breadcrumbs.map((crumb: { title: string }) => crumb.title)).toEqual([
      "Plan",
      "Below plan",
    ]);

    // Change sets that change a page below the draft, or add one there, are for editors only.
    const created = await request("POST", "/api/v1/handbook/change-sets", {
      userId: editor.id,
      body: { space: "it", title: "Plan the details" },
    });
    const number = created.body.number as number;
    const put = async (userId: string, body: object) =>
      request("PUT", `/api/v1/handbook/change-sets/${number}/pages`, { userId, body });
    expect((await put(editor.id, { path: "plan/below-plan/new", markdown: file("New") })).status).toBe(200);
    const visible = async (userId: string) => ({
      list: (await request("GET", "/api/v1/handbook/change-sets?status=all", { userId })).body.items.map(
        (item: { number: number }) => item.number,
      ),
      detail: (await request("GET", `/api/v1/handbook/change-sets/${number}`, { userId })).status,
    });
    expect(await visible(reader.id)).toEqual({ list: [], detail: 404 });
    expect(await visible(otherEditor.id)).toEqual({ list: [], detail: 404 });
    expect(await visible(editor.id)).toEqual({ list: [number], detail: 200 });

    // Readers cannot put pages there in their own change sets (the parent does not exist for them).
    const own = await request("POST", "/api/v1/handbook/change-sets", {
      userId: reader.id,
      body: { space: "it", title: "My idea" },
    });
    const mine = own.body.number as number;
    const readerPut = (body: object) =>
      request("PUT", `/api/v1/handbook/change-sets/${mine}/pages`, { userId: reader.id, body });
    const added = await readerPut({ path: "plan/below-plan/idea", markdown: file("Idea") });
    expect(added.status).toBe(422);
    expect(added.body.error.fields.path).toBe("The parent page “plan/below-plan” does not exist");
    // A taken path there answers like a free one.
    expect((await readerPut({ path: "plan/below-plan", markdown: file("Below plan") })).status).toBe(422);
    const moved = await readerPut({ pageId: laptop.id, path: "plan/laptop", markdown: laptop.markdown });
    expect(moved.status).toBe(422);
    const move = await request("POST", `/api/v1/handbook/change-sets/${mine}/pages/${laptop.id}/move`, {
      userId: reader.id,
      body: { path: "plan/laptop" },
    });
    expect(move.status).toBe(422);
    expect(
      (await request("GET", `/api/v1/handbook/change-sets/${mine}`, { userId: reader.id })).body.items,
    ).toEqual([]);

    // Published, the draft shows its pages to everyone again.
    const save = await request("PUT", `/api/v1/handbook/pages/${plan.id}`, {
      userId: editor.id,
      body: {
        markdown: plan.markdown.replace("status: draft", "status: active"),
        baseRevision: plan.revision,
      },
    });
    expect(save.status).toBe(200);
    for (const viewer of readers) expect(await look(viewer), JSON.stringify(viewer)).toEqual(shown);
    expect((await visible(reader.id)).detail).toBe(200);
  });
});
