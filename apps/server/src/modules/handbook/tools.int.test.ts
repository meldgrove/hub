import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { enableModule } from "../../core/modules";
import { getDb } from "../../db/client";
import { agentActivity } from "../../db/schema";
import { indexKnowledge } from "../../knowledge/indexer";
import { handbookKnowledge } from "./knowledge";
import { pages } from "./schema";
import {
  connectApp,
  createPage,
  createSpace,
  createTeam,
  createToken,
  createUser,
  mergeChangeSet,
  request,
  resetDatabase,
} from "../../test/handbook";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

/*
 * The Handbook's tools on the Hub's MCP server (/mcp), as an AI app the
 * person connected calls them.
 */

const MCP_HEADERS = { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
let sequence = 0;

const HANDBOOK_TOOLS = [
  "comment_on_change_set",
  "create_page",
  "delete_page",
  "edit_page",
  "get_change_set",
  "get_space_schema",
  "list_change_sets",
  "list_pages",
  "list_spaces",
  "move_page",
  "page_history",
  "read_page",
  "read_revision",
  "start_change_set",
  "submit_change_set",
  "undo_page_change",
  "write_page",
];

async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  return request("POST", "/mcp", {
    token,
    body: { jsonrpc: "2.0", id: ++sequence, method, params },
    headers: MCP_HEADERS,
  });
}

type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
};

async function call(token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const response = await rpc(token, "tools/call", { name, arguments: args });
  expect(response.status).toBe(200);
  expect(response.body.error).toBeUndefined();
  return response.body.result as ToolResult;
}

/** The structured result of a successful tool call. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read results loosely
async function data(token: string, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = await call(token, name, args);
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  return result.structuredContent;
}

async function setup() {
  const editor = await createUser({ name: "Ed Editor" });
  const reader = await createUser({ name: "Rea Reader" });
  const space = await createSpace({ slug: "it", name: "IT", members: { [editor.id]: "editor" } });
  const laptop = await createPage(space, {
    title: "Laptop",
    body: "Install the VPN client.\n\n## Wifi\n\nConnect to the office wifi.\n",
  });
  return { editor, reader, space, laptop, token: await connectApp(reader.id, "Claude") };
}

describe("MCP server", () => {
  beforeEach(resetDatabase);

  it("initializes and lists the tools with annotations", async () => {
    const { token } = await setup();
    const init = await rpc(token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.instructions).toContain("change set");
    const listed = async () =>
      (
        (await rpc(token, "tools/list")).body.result.tools as {
          name: string;
          annotations?: { readOnlyHint?: boolean };
        }[]
      ).filter((tool) => HANDBOOK_TOOLS.includes(tool.name));
    const tools = await listed();
    expect(tools.map((tool) => tool.name).sort()).toEqual(HANDBOOK_TOOLS);
    const readOnly = tools
      .filter((tool) => tool.annotations?.readOnlyHint)
      .map((tool) => tool.name)
      .sort();
    expect(readOnly).toEqual(
      [
        "get_change_set",
        "get_space_schema",
        "list_change_sets",
        "list_pages",
        "list_spaces",
        "page_history",
        "read_page",
        "read_revision",
      ].sort(),
    );
    // Offered only while the module is on.
    await enableModule(getDb(), "handbook", false);
    expect(await listed()).toEqual([]);
  });

  it("proposes changes in a change set that a person merges", async () => {
    const { editor, reader, laptop, token } = await setup();
    const started = await data(token, "start_change_set", { space: "it", title: "Better laptop page" });
    const number = started.changeSet as number;
    expect(started.url).toBe(`http://localhost:3000/handbook/changes/${number}`);

    const created = await data(token, "create_page", {
      change_set: number,
      page: "it/laptop/vpn",
      markdown: "---\ntitle: VPN\n---\n\nUse the VPN client.\n",
    });
    expect(created.page).toMatchObject({ page: "it/laptop/vpn", action: "create", title: "VPN" });
    const duplicate = await call(token, "create_page", {
      change_set: number,
      page: "it/laptop",
      markdown: "---\ntitle: X\n---\n",
    });
    expect(duplicate.isError).toBe(true);
    expect(duplicate.content[0]!.text).toContain("use write_page or edit_page");

    const read = await data(token, "read_page", { page: "it/laptop", change_set: number });
    expect(read).toMatchObject({ inChangeSet: false, revision: 1 });
    const edited = await data(token, "edit_page", {
      change_set: number,
      page: "it/laptop",
      edits: [{ old_text: "Connect to the office wifi.", new_text: "Connect to the office wifi (WPA3)." }],
    });
    expect(edited.page).toMatchObject({ action: "update", added: 1, removed: 1 });
    const proposed = await data(token, "read_page", { page: "it/laptop", change_set: number });
    expect(proposed.markdown).toContain("WPA3");
    const failing = await call(token, "edit_page", {
      change_set: number,
      page: "it/laptop",
      edits: [{ old_text: "not in the page", new_text: "x" }],
    });
    expect(failing.isError).toBe(true);
    expect(failing.content[0]!.text).toContain("not found");

    const detail = await data(token, "get_change_set", { change_set: number, include_diffs: true });
    expect(detail.pages).toHaveLength(2);
    expect(detail.pages.find((page: { action: string }) => page.action === "update").diff).toContain(
      "+ Connect to the office wifi (WPA3).",
    );

    const submitted = await data(token, "submit_change_set", { change_set: number, note: "Ready" });
    expect(submitted.status).toBe("in_review");
    // The app of an editor cannot merge either.
    const editorsApp = await createToken(editor.id);
    expect((await mergeChangeSet(number, { token: editorsApp })).status).toBe(403);
    const changeSet = await request("GET", `/api/v1/handbook/change-sets/${number}`, { userId: reader.id });
    expect(changeSet.body).toMatchObject({ author: { name: "Rea Reader" }, clientName: "Claude" });

    // Live stays as it is until a person merges.
    expect((await getDb().select().from(pages).where(eq(pages.id, laptop.id)))[0]?.markdown).not.toContain(
      "WPA3",
    );
    expect((await mergeChangeSet(number, { userId: editor.id })).status).toBe(200);
    const live = await data(token, "read_page", { page: "it/laptop" });
    expect(live.markdown).toContain("WPA3");
    expect(live.revision).toBe(2);
  });

  it("writes a whole page only over the version the app read", async () => {
    const { editor, laptop, token } = await setup();
    const { changeSet: number } = await data(token, "start_change_set", { space: "it", title: "Laptop" });
    const read = () => data(token, "read_page", { page: "it/laptop", change_set: number });
    const write = (markdown: string, version?: string) =>
      call(token, "write_page", { change_set: number, page: "it/laptop", markdown, version });
    const before = await read();
    expect(before.version).toBe("none");

    // A person changes the page in the same change set before the app writes it.
    const persons = laptop.markdown.replace("Install", "First install");
    const saved = await request("PUT", `/api/v1/handbook/change-sets/${number}/pages`, {
      userId: editor.id,
      body: { pageId: laptop.id, markdown: persons },
    });
    expect(saved.status).toBe(200);
    const late = await write(before.markdown.replace("office", "guest"), before.version);
    expect(late.isError).toBe(true);
    expect(late.content[0]!.text).toContain("Read it again");
    const now = await read();
    expect(now.markdown).toBe(persons);

    expect((await write(now.markdown.replace("office", "guest"), now.version)).isError).toBeFalsy();
    expect((await read()).markdown).toBe(persons.replace("office", "guest"));
    // Without a version it replaces the file, as before.
    expect((await write(laptop.markdown.replace("office", "guest"))).isError).toBeFalsy();
  });

  it("reads spaces, pages and history, and finds pages through the Hub's search", async () => {
    const { token, laptop } = await setup();
    const spaces = await data(token, "list_spaces");
    expect(spaces.spaces).toEqual([
      expect.objectContaining({ space: "it", name: "IT", url: "http://localhost:3000/handbook/it" }),
    ]);
    const list = await data(token, "list_pages", { space: "it" });
    expect(list.pages).toEqual([expect.objectContaining({ page: "it/laptop", title: "Laptop" })]);
    const schema = await data(token, "get_space_schema", { space: "it" });
    expect(schema.builtInProperties.map((property: { key: string }) => property.key)).toContain("title");
    const byId = await data(token, "read_page", { page: laptop.id });
    expect(byId.page).toBe("it/laptop");
    expect(byId.url).toBe("http://localhost:3000/handbook/it/laptop");
    for (const ref of ["/handbook/it/laptop", "/s/it/laptop", "http://localhost:3000/handbook/it/laptop"]) {
      expect((await data(token, "read_page", { page: ref })).page, ref).toBe("it/laptop");
    }
    const history = await data(token, "page_history", { page: "it/laptop" });
    expect(history.revisions[0]).toMatchObject({ number: 1, kind: "save" });
    expect(history.total).toBe(1);
    const revision = await data(token, "read_revision", { page: "it/laptop", revision: 1 });
    expect(revision.markdown).toContain("title: Laptop");
    const missing = await call(token, "read_page", { page: "it/nothing" });
    expect(missing.isError).toBe(true);

    // The Hub's search and fetch find the page once the worker indexed it.
    await indexKnowledge(getDb(), new Map([["handbook", handbookKnowledge]]), new AbortController().signal);
    const found = await data(token, "search", { query: "wifi" });
    expect(found.results[0]).toMatchObject({
      id: `handbook:${laptop.id}`,
      title: "Laptop",
      url: "http://localhost:3000/handbook/it/laptop",
    });
    const fetched = await data(token, "fetch", { id: `handbook:${laptop.id}` });
    expect(fetched.text).toContain("Connect to the office wifi.");
  });

  it("pages a long history", async () => {
    const { editor, laptop, token } = await setup();
    for (let base = 1; base <= 4; base++) {
      const saved = await request("PUT", `/api/v1/handbook/pages/${laptop.id}`, {
        userId: editor.id,
        body: { markdown: `---\ntitle: Laptop\n---\n\nVersion ${base + 1}.\n`, baseRevision: base },
      });
      expect(saved.status).toBe(200);
    }
    const newest = await data(token, "page_history", { page: "it/laptop", limit: 2 });
    expect(newest.total).toBe(5);
    expect(newest.revisions.map((revision: { number: number }) => revision.number)).toEqual([5, 4]);
    const older = await data(token, "page_history", { page: "it/laptop", limit: 2, offset: 3 });
    expect(older.revisions.map((revision: { number: number }) => revision.number)).toEqual([2, 1]);
  });

  it("acts as the app's person: spaces for other teams do not exist, and every call is logged", async () => {
    const { reader, token } = await setup();
    const colleague = await createUser({ name: "Col League" });
    const office = await createTeam("Office", [colleague.id]);
    const closed = await createSpace({ slug: "office", teams: [office.id] });
    await createPage(closed, { title: "Rota", body: "Who opens the office.\n" });
    expect((await data(token, "list_spaces")).spaces.map((space: { space: string }) => space.space)).toEqual([
      "it",
    ]);
    for (const [name, args] of [
      ["list_pages", { space: "office" }],
      ["read_page", { page: "office/rota" }],
      ["start_change_set", { space: "office", title: "Idea" }],
    ] as const) {
      const refused = await call(token, name, args);
      expect(refused.isError, name).toBe(true);
      expect(refused.content[0]!.text, name).toContain("No such");
    }
    // Neither does the Hub's search show its pages.
    await indexKnowledge(getDb(), new Map([["handbook", handbookKnowledge]]), new AbortController().signal);
    expect((await data(token, "search", { query: "rota" })).results).toEqual([]);
    const colleaguesApp = await connectApp(colleague.id, "Le Chat");
    expect((await data(colleaguesApp, "search", { query: "rota" })).results).toMatchObject([
      { title: "Rota" },
    ]);

    const logged = await getDb()
      .select({ action: agentActivity.action, query: agentActivity.query, results: agentActivity.results })
      .from(agentActivity)
      .where(eq(agentActivity.userId, reader.id));
    expect(logged.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["list_spaces", "list_pages", "read_page", "start_change_set", "search"]),
    );
    expect(logged.find((entry) => entry.action === "read_page")).toMatchObject({
      query: "office/rota",
      results: null,
    });
  });
});
