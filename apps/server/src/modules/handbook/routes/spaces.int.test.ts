import { beforeEach, describe, expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import path from "node:path";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { eq } from "drizzle-orm";
import { config } from "../../../config";
import { getDb } from "../../../db/client";
import { auditLog } from "../../../db/schema";
import { spaces } from "../schema";
import { createUser as createHubUser } from "../../../test/helpers";
import {
  createPage,
  createSpace,
  createTeam,
  createToken,
  createUser,
  request,
  resetDatabase,
  testApp,
} from "../../../test/handbook";

vi.mock("../../../auth/resolve", () => import("../../../test/resolve-mock"));

describe("spaces API", () => {
  beforeEach(resetDatabase);

  it("creates spaces (admins), lists them with roles and hides archived ones", async () => {
    const admin = await createUser({ isAdmin: true });
    const reader = await createUser();
    expect(
      (
        await request("POST", "/api/v1/handbook/spaces", {
          userId: reader.id,
          body: { slug: "it", name: "IT" },
        })
      ).status,
    ).toBe(403);
    const agent = await createToken(admin.id);
    expect(
      (await request("POST", "/api/v1/handbook/spaces", { token: agent, body: { slug: "it", name: "IT" } }))
        .status,
    ).toBe(403);
    const created = await request("POST", "/api/v1/handbook/spaces", {
      userId: admin.id,
      body: { slug: "it", name: "IT", description: "Devices and accounts", ownerIds: [reader.id] },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      slug: "it",
      access: "everyone",
      teams: [],
      owners: [{ id: reader.id }],
    });
    const space = await request("GET", "/api/v1/handbook/spaces/it", { userId: reader.id });
    expect(space.body).toMatchObject({
      slug: "it",
      pageCount: 0,
      openChangeSets: 0,
      myRole: "owner",
      abilities: { manage: true, manageOwners: false },
      properties: [],
    });
    // Without a template: the default page types, no pages.
    expect(space.body.pageTypes.map((pageType: { key: string }) => pageType.key)).toEqual([
      "overview",
      "how-to",
      "policy",
      "reference",
    ]);
    expect(
      (
        await request("POST", "/api/v1/handbook/spaces", {
          userId: admin.id,
          body: { slug: "it", name: "Again" },
        })
      ).status,
    ).toBe(409);
    for (const slug of ["Not valid", "changes", "files"]) {
      expect(
        (await request("POST", "/api/v1/handbook/spaces", { userId: admin.id, body: { slug, name: "X" } }))
          .status,
        slug,
      ).toBe(422);
    }

    const list = await request("GET", "/api/v1/handbook/spaces", { userId: admin.id });
    expect(list.body.items).toMatchObject([{ slug: "it", myRole: null, archived: false }]);
    await request("POST", "/api/v1/handbook/spaces/it/archive", { userId: admin.id });
    expect((await request("GET", "/api/v1/handbook/spaces", { userId: reader.id })).body.items).toHaveLength(
      0,
    );
    const withArchived = await request("GET", "/api/v1/handbook/spaces?archived=include", {
      userId: admin.id,
    });
    expect(withArchived.body.items[0].archived).toBe(true);
    const archived = await request("GET", "/api/v1/handbook/spaces/it", { userId: reader.id });
    expect(archived.body.abilities.editLive).toBe(false);
    await request("POST", "/api/v1/handbook/spaces/it/unarchive", { userId: admin.id });
    const [row] = await getDb().select().from(spaces).where(eq(spaces.slug, "it"));
    await createPage(row!, { title: "Laptop" });
    await createPage(row!, { title: "VPN" });
    const counted = await request("GET", "/api/v1/handbook/spaces", { userId: reader.id });
    expect(counted.body.items[0].pageCount).toBe(2);
    expect((await request("GET", "/api/v1/handbook/spaces/it", { userId: reader.id })).body.pageCount).toBe(
      2,
    );
    const actions = await getDb().select({ action: auditLog.action }).from(auditLog);
    expect(actions.map((entry) => entry.action)).toEqual([
      "space.created",
      "space.archived",
      "space.unarchived",
    ]);
  });

  it("keeps spaces for teams to their people and owners; admins manage them without reading them", async () => {
    const admin = await createUser({ isAdmin: true });
    const lead = await createUser();
    const colleague = await createUser();
    const outsider = await createUser();
    const office = await createTeam("Office", [lead.id, colleague.id]);
    const closed = await createTeam("Closed", [outsider.id], { isActive: false });
    const noRole = await createHubUser(null, { email: "no.role@example.org", name: "No Role" });

    const refused = async (body: object) =>
      (
        await request("POST", "/api/v1/handbook/spaces", {
          userId: admin.id,
          body: { slug: "office", name: "Office", ...body },
        })
      ).body.error.fields;
    expect(await refused({ access: "teams" })).toMatchObject({ teamIds: "Choose at least one team" });
    expect(await refused({ access: "teams", teamIds: [closed.id] })).toMatchObject({
      teamIds: "Choose teams from the list",
    });
    expect(await refused({ ownerIds: [noRole.id] })).toMatchObject({
      ownerIds: "Choose people from the list",
    });

    const created = await request("POST", "/api/v1/handbook/spaces", {
      userId: admin.id,
      body: { slug: "office", name: "Office", access: "teams", teamIds: [office.id], ownerIds: [lead.id] },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      access: "teams",
      teams: [{ id: office.id, name: "Office" }],
      owners: [{ id: lead.id }],
    });
    const [row] = await getDb().select().from(spaces).where(eq(spaces.slug, "office"));
    const page = await createPage(row!, { title: "Rota" });

    const reads = async (userId: string) => ({
      listed: (await request("GET", "/api/v1/handbook/spaces", { userId })).body.items.map(
        (item: { slug: string }) => item.slug,
      ),
      space: (await request("GET", "/api/v1/handbook/spaces/office", { userId })).status,
      page: (await request("GET", `/api/v1/handbook/pages/${page.id}`, { userId })).status,
      tree: (await request("GET", "/api/v1/handbook/spaces/office/tree", { userId })).status,
      changeSet: (
        await request("POST", "/api/v1/handbook/change-sets", {
          userId,
          body: { space: "office", title: "Idea" },
        })
      ).status,
    });
    const reader = { listed: ["office"], space: 200, page: 200, tree: 200, changeSet: 201 };
    const stranger = { listed: [], space: 404, page: 404, tree: 404, changeSet: 404 };
    expect(await reads(lead.id)).toEqual(reader);
    expect(await reads(colleague.id)).toEqual(reader);
    expect(await reads(outsider.id)).toEqual(stranger);
    // Its recent changes answer like those of a space that does not exist.
    for (const space of ["office", "nothing"]) {
      expect(
        (await request("GET", `/api/v1/handbook/recent?space=${space}`, { userId: outsider.id })).status,
      ).toBe(404);
    }
    expect(
      (await request("GET", "/api/v1/handbook/recent?space=office", { userId: colleague.id })).status,
    ).toBe(200);
    // Admins hold no more than others: not in the team, they do not read it.
    expect(await reads(admin.id)).toEqual(stranger);

    // But they see it among all spaces and manage it.
    const all = await request("GET", "/api/v1/handbook/admin/spaces", { userId: admin.id });
    expect(all.body.items).toMatchObject([{ slug: "office", access: "teams", owners: [{ id: lead.id }] }]);
    expect(all.body.teams.map((team: { name: string }) => team.name)).toEqual(["Office"]);
    expect((await request("GET", "/api/v1/handbook/admin/spaces", { userId: lead.id })).status).toBe(403);
    // The space's owner chooses editors, also people outside the team: they read it then.
    expect(
      (
        await request("PUT", `/api/v1/handbook/spaces/office/members/${outsider.id}`, {
          userId: lead.id,
          body: { role: "editor" },
        })
      ).status,
    ).toBe(200);
    expect((await reads(outsider.id)).space).toBe(200);
    // Admins choose owners, also of spaces they cannot read.
    const members = await request("PUT", `/api/v1/handbook/spaces/office/members/${colleague.id}`, {
      userId: admin.id,
      body: { role: "owner" },
    });
    expect(members.status).toBe(200);
    expect(
      members.body.items
        .map((member: { userId: string; role: string }) => [member.userId, member.role])
        .sort(),
    ).toEqual(
      [
        [lead.id, "owner"],
        [colleague.id, "owner"],
        [outsider.id, "editor"],
      ].sort(),
    );
    // Only admins change who reads a space.
    expect(
      (
        await request("PUT", "/api/v1/handbook/spaces/office/access", {
          userId: lead.id,
          body: { access: "everyone" },
        })
      ).status,
    ).toBe(403);
    const opened = await request("PUT", "/api/v1/handbook/spaces/office/access", {
      userId: admin.id,
      body: { access: "everyone" },
    });
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ access: "everyone", teams: [] });
    expect((await reads(admin.id)).space).toBe(200);
    // Archiving does not need reading either.
    await request("PUT", "/api/v1/handbook/spaces/office/access", {
      userId: admin.id,
      body: { access: "teams", teamIds: [office.id] },
    });
    expect(
      (await request("POST", "/api/v1/handbook/spaces/office/archive", { userId: admin.id })).status,
    ).toBe(200);
    const actions = await getDb().select({ action: auditLog.action }).from(auditLog);
    expect(actions.map((entry) => entry.action)).toEqual([
      "space.created",
      "space.member_set",
      "space.member_set",
      "space.access_changed",
      "space.access_changed",
      "space.archived",
    ]);
  });

  it("tells admins without draft access which pages block a change only as far as they see them", async () => {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    const space = await createSpace({ slug: "it", members: { [owner.id]: "owner" } });
    await createPage(space, { title: "Laptop" });
    await createPage(space, {
      title: "Secret plan",
      markdown: "---\ntitle: Secret plan\nstatus: draft\n---\n",
    });
    const required = {
      properties: [{ key: "team", label: "Team", type: "text", required: true, help: "" }],
    };
    const byAdmin = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: admin.id,
      body: required,
    });
    expect(byAdmin.status).toBe(422);
    expect(byAdmin.body.error.message).toContain("Laptop");
    expect(byAdmin.body.error.message).toContain("pages only the space's editors see");
    expect(byAdmin.body.error.message).not.toContain("Secret plan");
    const byOwner = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: owner.id,
      body: required,
    });
    expect(byOwner.body.error.message).toContain("Laptop, Secret plan");
  });

  it("creates a space from a template with its page types, properties and starter pages", async () => {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    expect(
      (
        await request("POST", "/api/v1/handbook/spaces", {
          userId: admin.id,
          body: { slug: "it", name: "IT", template: "intranet" },
        })
      ).status,
    ).toBe(422);
    const created = await request("POST", "/api/v1/handbook/spaces", {
      userId: admin.id,
      body: { slug: "it", name: "IT", template: "it", ownerIds: [owner.id] },
    });
    expect(created.status).toBe(201);
    const space = await request("GET", "/api/v1/handbook/spaces/it", { userId: owner.id });
    expect(space.body.pageTypes.map((pageType: { key: string }) => pageType.key)).toEqual([
      "overview",
      "how-to",
      "policy",
      "reference",
      "tool",
      "troubleshooting",
    ]);
    expect(space.body.properties.map((property: { key: string }) => property.key)).toEqual([
      "systems",
      "audience",
    ]);
    expect(space.body.pageCount).toBe(6);

    const tree = await request("GET", "/api/v1/handbook/spaces/it/tree", { userId: owner.id });
    expect(tree.body.items.map((page: { path: string }) => page.path)).toEqual([
      "software",
      "how-to-guides",
      "onboarding-and-offboarding",
      "help",
      "policies",
      "it-team",
    ]);
    const software = await request("GET", "/api/v1/handbook/spaces/it/pages/by-path?path=software", {
      userId: owner.id,
    });
    expect(software.body.markdown).toContain(
      "title: Software\ndescription: The apps and systems we use.\ntype: overview\n",
    );

    // A policy needs an owner and a review date.
    const policy = await request("POST", "/api/v1/handbook/spaces/it/pages", {
      userId: owner.id,
      body: {
        parentPath: "policies",
        markdown: "---\ntitle: Passwords\ntype: policy\n---\n\nUse a password manager.\n",
      },
    });
    expect(policy.status).toBe(422);
    expect(policy.body.error.fields).toMatchObject({
      "properties.owner": "Pages of type “Policy” need “Owner”",
      "properties.reviewed": "Pages of type “Policy” need “Last reviewed”",
    });
    // The admin who created it reads it, and edits only as an owner or editor.
    expect(
      (
        await request("POST", "/api/v1/handbook/spaces/it/pages", {
          userId: admin.id,
          body: { markdown: "---\ntitle: Admin page\n---\n" },
        })
      ).status,
    ).toBe(403);
  });

  it("lets owners choose editors and only admins choose owners", async () => {
    const admin = await createUser({ isAdmin: true });
    const owner = await createUser();
    const editor = await createUser();
    const newcomer = await createUser({ email: "new.person@example.org" });
    const other = await createUser();
    const noRole = await createHubUser(null, { email: "no.role@example.org", name: "No Role" });
    await createSpace({ slug: "it", members: { [owner.id]: "owner", [editor.id]: "editor" } });
    const put = (userId: string, memberId: string, role: string) =>
      request("PUT", `/api/v1/handbook/spaces/it/members/${memberId}`, { userId, body: { role } });
    const add = await put(owner.id, newcomer.id, "editor");
    expect(add.status).toBe(200);
    expect(add.body.items).toContainEqual(
      expect.objectContaining({ userId: newcomer.id, email: "new.person@example.org", role: "editor" }),
    );
    // Only people with access to the Hub.
    expect((await put(owner.id, noRole.id, "editor")).status).toBe(422);
    expect((await put(owner.id, other.id, "owner")).status).toBe(403);
    expect(
      (await request("DELETE", `/api/v1/handbook/spaces/it/members/${owner.id}`, { userId: owner.id }))
        .status,
    ).toBe(403);
    expect((await put(editor.id, other.id, "editor")).status).toBe(403);
    const agent = await createToken(owner.id);
    expect(
      (
        await request("PUT", `/api/v1/handbook/spaces/it/members/${other.id}`, {
          token: agent,
          body: { role: "editor" },
        })
      ).status,
    ).toBe(403);
    expect((await put(admin.id, other.id, "owner")).status).toBe(200);
    const removed = await request("DELETE", `/api/v1/handbook/spaces/it/members/${newcomer.id}`, {
      userId: owner.id,
    });
    expect(removed.body.items.map((member: { userId: string }) => member.userId)).not.toContain(newcomer.id);
    const listed = await request("GET", "/api/v1/handbook/spaces", { userId: editor.id });
    expect(listed.body.items).toMatchObject([{ slug: "it", myRole: "editor" }]);
  });

  it("changes properties only when every page still fits", async () => {
    const owner = await createUser();
    const space = await createSpace({ slug: "it", members: { [owner.id]: "owner" } });
    const properties = [
      { key: "team", label: "Team", type: "select", options: ["it", "hr"], required: false, help: "" },
    ];
    const set = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: owner.id,
      body: { properties, pageTypes: [{ key: "workflow", label: "Workflow", requiredProperties: ["team"] }] },
    });
    expect(set.status).toBe(200);
    expect(set.body.pageTypes[0]).toMatchObject({ key: "workflow", template: "" });
    await createPage(
      { ...space, properties: set.body.properties, pageTypes: set.body.pageTypes },
      { title: "Backup", markdown: "---\ntitle: Backup\nteam: hr\n---\n" },
    );
    const narrower = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: owner.id,
      body: { properties: [{ ...properties[0], options: ["it"] }] },
    });
    expect(narrower.status).toBe(422);
    expect(narrower.body.error.message).toContain("Backup");
    const broken = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: owner.id,
      body: {
        properties: [],
        pageTypes: [{ key: "workflow", label: "Workflow", requiredProperties: ["team"] }],
      },
    });
    expect(broken.status).toBe(422);
    const renamed = await request("PATCH", "/api/v1/handbook/spaces/it", {
      userId: owner.id,
      body: { name: "Tech" },
    });
    expect(renamed.body.name).toBe("Tech");
  });

  it("exports the space with the uploads its pages use", async () => {
    const editor = await createUser();
    const space = await createSpace({ slug: "it", members: { [editor.id]: "editor" } });
    const upload = async (name: string, type: string, content: Uint8Array) => {
      const form = new FormData();
      form.append("file", new File([content.slice()], name, { type }));
      const response = await request("POST", "/api/v1/handbook/spaces/it/files", { userId: editor.id, form });
      expect(response.status).toBe(201);
      return response.body as { id: string; url: string; markdown: string };
    };
    // Bytes that do not survive a text round trip, and a name with a space.
    const pngBytes = Uint8Array.from({ length: 300_000 }, (_, index) => (index * 7919) % 256);
    const image = await upload("vpn screen.png", "image/png", pngBytes);
    const pdf = await upload("guide.pdf", "application/pdf", strToU8("%PDF-1.7 guide"));
    await upload("unused.png", "image/png", strToU8("not used"));
    await createPage(space, { title: "Existing", body: "Old text.\n" });
    await createPage(space, { title: "VPN", slug: "vpn", body: `${image.markdown}\n\n${pdf.markdown}\n` });
    await createPage(space, {
      title: "Draft",
      slug: "draft",
      markdown: `---\ntitle: Draft\nstatus: draft\n---\n\n${pdf.markdown}\n`,
    });

    const reader = await createUser();
    const response = await testApp().request("/api/v1/handbook/spaces/it/export", {
      headers: { "x-test-user": reader.id },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    const exported = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Object.keys(exported).sort()).toEqual(
      [
        "_space.yaml",
        "existing.md",
        `files/${image.id}/vpn screen.png`,
        `files/${pdf.id}/guide.pdf`,
        "vpn.md",
      ].sort(),
    );
    expect(strFromU8(exported["existing.md"]!)).toBe("---\ntitle: Existing\n---\n\nOld text.\n");
    // Links to uploads point to files/<id>/<name>, from the zip's folder.
    expect(strFromU8(exported["vpn.md"]!)).toContain(`(/files/${image.id}/vpn%20screen.png)`);
    expect(exported[`files/${image.id}/vpn screen.png`]).toEqual(pngBytes);
    expect(strFromU8(exported[`files/${pdf.id}/guide.pdf`]!)).toBe("%PDF-1.7 guide");
    expect(strFromU8(exported["_space.yaml"]!)).toContain("pageTypes:");

    // Editors get drafts, and uploads only drafts use.
    const asEditor = await testApp().request("/api/v1/handbook/spaces/it/export", {
      headers: { "x-test-user": editor.id },
    });
    const withDrafts = unzipSync(new Uint8Array(await asEditor.arrayBuffer()));
    expect(Object.keys(withDrafts)).toContain("draft.md");

    // An upload missing on disk is left out; the rest still exports.
    await rm(path.join(config().FILES_DIR, image.id.slice(0, 2), image.id), { force: true });
    const again = await testApp().request("/api/v1/handbook/spaces/it/export", {
      headers: { "x-test-user": reader.id },
    });
    const partial = unzipSync(new Uint8Array(await again.arrayBuffer()));
    expect(Object.keys(partial).sort()).toEqual([
      "_space.yaml",
      "existing.md",
      `files/${pdf.id}/guide.pdf`,
      "vpn.md",
    ]);
  });
});
