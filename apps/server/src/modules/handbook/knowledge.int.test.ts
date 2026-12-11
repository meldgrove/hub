import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { knowledgeQueue } from "../../db/schema";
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
});
