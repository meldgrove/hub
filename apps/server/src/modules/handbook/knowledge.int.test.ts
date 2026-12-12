import { beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { auditLog, knowledgeQueue } from "../../db/schema";
import { indexKnowledge } from "../../knowledge/indexer";
import { createPage, createSpace, createTeam, createUser, request, resetDatabase } from "../../test/handbook";
import { handbookKnowledge } from "./knowledge";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

const file = (title: string, extra = "") => `---\ntitle: ${title}\n${extra}---\n\nText of ${title}.\n`;

async function queued() {
  const rows = await getDb()
    .select({ key: knowledgeQueue.key })
    .from(knowledgeQueue)
    .where(eq(knowledgeQueue.source, "handbook"));
  return new Set(rows.map((row) => row.key));
}

describe("the Handbook in the shared index", () => {
  beforeEach(resetDatabase);

  it("only offers types of readable pages, including drafts, without turning readers into owners", async () => {
    const owner = await createUser();
    const reader = await createUser();
    const other = await createUser({ isAdmin: true });
    const team = await createTeam("Office", [reader.id]);
    const space = await createSpace({
      slug: "office",
      teams: [team.id],
      members: { [owner.id]: "owner" },
      pageTypes: ["guide", "forecast"].map((key) => ({
        key,
        label: key,
        template: "",
        requiredProperties: [],
      })),
    });
    await createPage(space, { title: "Budget", markdown: file("Budget", "type: guide\n") });
    await createPage(space, {
      title: "Budget plan",
      markdown: file("Budget plan", "type: forecast\nstatus: draft\n"),
    });
    await indexKnowledge(getDb(), new Map([["handbook", handbookKnowledge]]), new AbortController().signal);
    const choices = async (userId: string) =>
      (await request("GET", "/api/v1/search/filters", { userId })).body;
    expect(await choices(other.id)).toEqual({ sources: [], types: [], teams: [] });
    expect(await choices(reader.id)).toEqual({ sources: ["handbook"], types: ["guide"], teams: [] });
    expect(await choices(owner.id)).toEqual({
      sources: ["handbook"],
      types: ["forecast", "guide"],
      teams: [],
    });
    const search = async (userId: string, filter: string) =>
      (await request("GET", `/api/v1/search?q=budget&source=handbook&${filter}`, { userId })).body.items;
    expect(await search(other.id, "type=guide")).toEqual([]);
    expect(await search(reader.id, "type=forecast")).toEqual([]);
    expect(await search(reader.id, `team=${team.id}`)).toEqual([]);
    expect(await search(owner.id, "type=forecast")).toHaveLength(1);
  });

  it("gives each page the readers of its space, and drafts only to its owners and editors", async () => {
    const owner = await createUser();
    const editor = await createUser();
    const office = await createTeam("Office");
    const open = await createSpace({ slug: "it", members: { [owner.id]: "owner", [editor.id]: "editor" } });
    const closed = await createSpace({
      slug: "office",
      teams: [office.id],
      members: { [owner.id]: "owner" },
    });
    const laptop = await createPage(open, {
      title: "Laptop",
      markdown: file("Laptop", "tags: [hardware]\n"),
    });
    const plan = await createPage(open, { title: "Plan", markdown: file("Plan", "status: draft\n") });
    const belowPlan = await createPage(open, { title: "Steps", parentPath: "plan", markdown: file("Steps") });
    const rota = await createPage(closed, { title: "Rota" });

    const document = (id: string) => handbookKnowledge.document(getDb(), id);
    expect(await document(laptop.id)).toMatchObject({
      type: "page",
      title: "Laptop",
      path: "/handbook/it/laptop",
      status: "active",
      metadata: { space: "it", tags: ["hardware"] },
      readers: "everyone",
    });
    expect((await document(laptop.id))?.body).toContain("Text of Laptop.");
    const editors = { teams: [], people: expect.arrayContaining([owner.id, editor.id]) };
    expect((await document(plan.id))?.readers).toEqual(editors);
    expect((await document(belowPlan.id))?.readers).toEqual(editors);
    expect((await document(rota.id))?.readers).toEqual({ teams: [office.id], people: [owner.id] });
    expect(await document("not-a-page")).toBeNull();
    expect(new Set(await handbookKnowledge.keys(getDb()))).toEqual(
      new Set([laptop.id, plan.id, belowPlan.id, rota.id]),
    );

    // Published, the draft and the pages below it are for everyone again.
    await getDb().delete(knowledgeQueue);
    const published = await request("PUT", `/api/v1/handbook/pages/${plan.id}`, {
      userId: editor.id,
      body: { markdown: file("Plan", "status: active\n"), baseRevision: plan.revision },
    });
    expect(published.status).toBe(200);
    expect(await queued()).toEqual(new Set([plan.id, belowPlan.id]));
    expect((await document(belowPlan.id))?.readers).toBe("everyone");

    // In the trash, a page leaves the index.
    expect(
      (await request("DELETE", `/api/v1/handbook/pages/${belowPlan.id}`, { userId: editor.id })).status,
    ).toBe(204);
    expect(await document(belowPlan.id)).toBeNull();
  });

  it("queues every page of a space when its access or its people change", async () => {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    const newcomer = await createUser();
    const office = await createTeam("Office");
    const space = await createSpace({ slug: "it", members: { [owner.id]: "owner" } });
    const pages = [await createPage(space, { title: "Laptop" }), await createPage(space, { title: "VPN" })];
    const all = new Set(pages.map((page) => page.id));

    await getDb().delete(knowledgeQueue);
    const access = await request("PUT", "/api/v1/handbook/spaces/it/access", {
      userId: admin.id,
      body: { access: "teams", teamIds: [office.id] },
    });
    expect(access.status).toBe(200);
    expect(await queued()).toEqual(all);
    expect((await handbookKnowledge.document(getDb(), pages[0]!.id))?.readers).toEqual({
      teams: [office.id],
      people: [owner.id],
    });

    await getDb().delete(knowledgeQueue);
    const added = await request("PUT", `/api/v1/handbook/spaces/it/members/${newcomer.id}`, {
      userId: owner.id,
      body: { role: "editor" },
    });
    expect(added.status).toBe(200);
    expect(await queued()).toEqual(all);

    await getDb().delete(knowledgeQueue);
    expect(
      (await request("DELETE", `/api/v1/handbook/spaces/it/members/${newcomer.id}`, { userId: owner.id }))
        .status,
    ).toBe(200);
    expect(await queued()).toEqual(all);
  });

  it("hides a space's pages from search at once when its access narrows", async () => {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    const reader = await createUser();
    const office = await createTeam("Office");
    const space = await createSpace({ slug: "it", members: { [owner.id]: "owner", [reader.id]: "editor" } });
    await createPage(space, { title: "Laptop" });
    const index = () =>
      indexKnowledge(getDb(), new Map([["handbook", handbookKnowledge]]), new AbortController().signal);
    const found = async (userId: string) =>
      (await request("GET", "/api/v1/search?q=Laptop", { userId })).body.items.length as number;
    await index();
    expect(await found(reader.id)).toBe(1);

    // A removed member may lose access: nobody finds the pages until the index
    // runs, which finds that everyone still reads this space.
    const removed = await request("DELETE", `/api/v1/handbook/spaces/it/members/${reader.id}`, {
      userId: owner.id,
    });
    expect(removed.status).toBe(200);
    expect(await found(reader.id)).toBe(0);
    await index();
    expect(await found(reader.id)).toBe(1);

    // Only a team reads the space now: everyone else finds nothing, before and after the index runs.
    const access = await request("PUT", "/api/v1/handbook/spaces/it/access", {
      userId: admin.id,
      body: { access: "teams", teamIds: [office.id] },
    });
    expect(access.status).toBe(200);
    expect(await found(reader.id)).toBe(0);
    await index();
    expect(await found(reader.id)).toBe(0);
    expect(await found(owner.id)).toBe(1);
  });

  it("names a space for bots: admins only, never a module's ID, and its pages follow", async () => {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    const space = await createSpace({ slug: "it", name: "IT", members: { [owner.id]: "owner" } });
    const pages = [await createPage(space, { title: "Laptop" }), await createPage(space, { title: "VPN" })];
    const all = new Set(pages.map((page) => page.id));
    const name = (collection: unknown, userId = admin.id) =>
      request("PUT", "/api/v1/handbook/spaces/it/collection", { userId, body: { collection } });

    await getDb().delete(knowledgeQueue);
    // Owners manage their space, but not its name for bots.
    expect((await name("itkb", owner.id)).status).toBe(403);
    for (const collection of ["handbook", "logbook", "IT KB", "1st", "-it", "x".repeat(41), ""]) {
      const refused = await name(collection);
      expect(refused.status, collection).toBe(422);
      expect(Object.keys(refused.body.error.fields)).toEqual(["collection"]);
    }
    expect((await name("handbook")).body.error.fields.collection).toBe(
      "This is the name of a module; choose another",
    );
    expect(await queued()).toEqual(new Set());

    const named = await name(" itkb ");
    expect(named.status).toBe(200);
    expect(named.body).toMatchObject({ slug: "it", collection: "itkb" });
    expect(await queued()).toEqual(all);
    expect(await handbookKnowledge.document(getDb(), pages[0]!.id)).toMatchObject({ collection: "itkb" });
    const listed = await request("GET", "/api/v1/handbook/admin/spaces", { userId: admin.id });
    expect(listed.body.items).toMatchObject([{ slug: "it", collection: "itkb" }]);

    // The same name again changes nothing.
    await getDb().delete(knowledgeQueue);
    expect((await name("itkb")).status).toBe(200);
    expect(await queued()).toEqual(new Set());

    const removed = await name(null);
    expect(removed.body.collection).toBeNull();
    expect(await queued()).toEqual(all);
    expect((await handbookKnowledge.document(getDb(), pages[0]!.id))?.collection).toBeNull();
    expect((await name("itkb", owner.id)).status).toBe(403);
    expect(
      (
        await request("PUT", "/api/v1/handbook/spaces/none/collection", {
          userId: admin.id,
          body: { collection: "itkb" },
        })
      ).status,
    ).toBe(404);

    const entries = await getDb().select().from(auditLog).orderBy(asc(auditLog.createdAt));
    expect(entries.map((entry) => [entry.action, entry.summary])).toEqual([
      ["space.collection_changed", "Named the space IT “itkb” for bots"],
      ["space.collection_changed", "Removed the name for bots of the space IT"],
    ]);
  });
});
