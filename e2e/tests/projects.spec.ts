import { expect, test, type Page } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { APP, apiCall, sidebar, signIn } from "./helpers";

/*
 * Projects: Ada plans a project and gives Fiona a task; Fiona finds it on My
 * tasks, starts it and comments; Ada undoes the status change. Then Oscar
 * connects a real MCP client through the Hub's sign-in, which creates and
 * changes a task for him; the history shows it as AI, and Oscar undoes it.
 */

const PROJECT = "Website relaunch";
const TASK = "Write the new start page copy";

/** The undo button of the history entry with this text. */
const undoOf = (page: Page, text: string) =>
  page.getByRole("listitem").filter({ hasText: text }).getByRole("button", { name: "Undo" });

test("people plan a project, work on a task and undo a change", async ({ browser }) => {
  const ada = await signIn(browser, "ada");
  await expect(sidebar(ada).getByRole("link", { name: "Projects" })).toBeVisible();
  await apiCall(ada, "POST", "/directory/sync");

  await sidebar(ada).getByRole("link", { name: "Projects" }).click();
  await ada.getByRole("link", { name: "New project" }).click();
  await ada.getByLabel("Name").fill(PROJECT);
  await ada.getByLabel("Goal").fill("A clearer website that answers the five most common questions.");
  await ada.getByLabel("Members", { exact: true }).click();
  await ada.getByRole("option", { name: "Fiona Backend" }).click();
  await ada.keyboard.press("Escape");
  await ada.getByLabel("Instructions for AI").fill("Write in plain English. Every task needs an assignee.");
  await ada.getByRole("button", { name: "Create project" }).click();
  await expect(ada.getByRole("heading", { level: 1 })).toContainText(PROJECT);
  await expect(ada.getByText("Write in plain English.", { exact: false })).toBeVisible();

  await ada.getByRole("button", { name: "New task" }).click();
  const dialog = ada.getByRole("dialog");
  await dialog.getByLabel("Title").fill(TASK);
  await dialog.getByLabel("Assignee", { exact: true }).click();
  await ada.getByRole("option", { name: "Fiona Backend" }).click();
  await dialog.getByLabel("Due").fill("2027-01-15");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await expect(ada.getByRole("link", { name: new RegExp(TASK) })).toBeVisible();

  // Fiona finds the task on My tasks, starts it and comments.
  const fiona = await signIn(browser, "fiona");
  await sidebar(fiona).getByRole("link", { name: "My tasks" }).click();
  await expect(fiona.getByRole("heading", { name: "My tasks", level: 1 })).toBeVisible();
  await fiona.getByRole("link", { name: new RegExp(TASK) }).click();
  await expect(fiona.getByRole("heading", { level: 1 })).toContainText(TASK);
  await fiona.getByRole("combobox", { name: "Status" }).selectOption("in_progress");
  await expect(fiona.getByText("Status: In progress", { exact: true })).toBeVisible();
  await fiona
    .getByRole("textbox", { name: "Write a comment" })
    .fill("The first draft is in the shared folder.");
  await fiona.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(fiona.getByText("The first draft is in the shared folder.")).toBeVisible();

  // Ada undoes the status change; the comment stays.
  await ada.getByRole("link", { name: new RegExp(TASK) }).click();
  await expect(ada.getByRole("combobox", { name: "Status" })).toHaveValue("in_progress");
  await undoOf(ada, "Status: To do → In progress").click();
  await expect(ada.getByRole("combobox", { name: "Status" })).toHaveValue("todo");
  await expect(ada.getByText("Undone", { exact: true })).toBeVisible();
  await expect(ada.getByText("The first draft is in the shared folder.")).toBeVisible();

  await ada.context().close();
  await fiona.context().close();
});

test("the project's board moves tasks between statuses", async ({ browser }) => {
  const oscar = await signIn(browser, "oscar");
  await expect(sidebar(oscar).getByRole("link", { name: "Projects" })).toBeVisible();
  const me = await apiCall<{ id: string }>(oscar, "GET", "/me");
  const { number } = await apiCall<{ number: number }>(oscar, "POST", "/projects", {
    name: "Team offsite",
    status: "active",
    ownerId: me.id,
  });
  const book = await apiCall<{ number: number }>(oscar, "POST", `/projects/P-${number}/tasks`, {
    title: "Book the venue",
    assigneeId: me.id,
  });
  await apiCall(oscar, "POST", `/projects/P-${number}/tasks`, {
    title: "Plan the agenda",
    status: "in_progress",
  });

  await oscar.goto(`/projects/P-${number}`);
  await oscar.getByRole("radio", { name: "Board" }).click();
  await expect(oscar).toHaveURL(/view=board/);
  const column = (name: string) => oscar.getByRole("region", { name });
  const card = (title: string) => oscar.getByRole("listitem").filter({ hasText: title });
  await expect(column("To do").getByRole("link", { name: /Book the venue/ })).toBeVisible();

  // Drag a card to another column, and move one with its menu.
  await card("Book the venue").dragTo(column("Done"));
  await expect(column("Done").getByRole("link", { name: /Book the venue/ })).toBeVisible();
  await expect(oscar.getByText(`T-${book.number} moved to Done`)).toBeVisible();
  await card("Plan the agenda")
    .getByRole("button", { name: /^Move T-/ })
    .click();
  await oscar.getByRole("menuitem", { name: "Blocked" }).click();
  await expect(column("Blocked").getByRole("link", { name: /Plan the agenda/ })).toBeVisible();

  // The board stays after a reload; the move is in the task's history and can be undone.
  await oscar.reload();
  await expect(column("Done").getByRole("link", { name: /Book the venue/ })).toBeVisible();
  await column("Done")
    .getByRole("link", { name: /Book the venue/ })
    .click();
  await expect(oscar.getByRole("combobox", { name: "Status" })).toHaveValue("done");
  await undoOf(oscar, "Status: To do → Done").click();
  await expect(oscar.getByRole("combobox", { name: "Status" })).toHaveValue("todo");

  await oscar.context().close();
});

/** An MCP client's sign-in state, kept in memory (as an AI app keeps it). */
class MemoryProvider implements OAuthClientProvider {
  information?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authorizationUrl?: URL;

  constructor(readonly redirectUrl: string) {}

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "E2E Agent",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation() {
    return this.information;
  }
  saveClientInformation(information: OAuthClientInformationMixed) {
    this.information = information;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
}

type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content: unknown };

test("a task without a project stays in the inbox of its two people until it moves", async ({ browser }) => {
  // Ada, an admin, syncs the directory so that Oscar can be chosen.
  const ada = await signIn(browser, "ada");
  await expect(sidebar(ada).getByRole("link", { name: "Projects" })).toBeVisible();
  await apiCall(ada, "POST", "/directory/sync");
  const fiona = await signIn(browser, "fiona");
  await expect(sidebar(fiona).getByRole("link", { name: "Projects" })).toBeVisible();
  const me = await apiCall<{ id: string }>(fiona, "GET", "/me");
  const { number } = await apiCall<{ number: number }>(fiona, "POST", "/projects", {
    name: "Donor day",
    status: "active",
    ownerId: me.id,
  });

  // Fiona adds a task without a project for Oscar.
  await sidebar(fiona).getByRole("link", { name: "Projects" }).click();
  await fiona.getByRole("link", { name: "Inbox" }).click();
  await expect(fiona.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  await fiona.getByRole("button", { name: "New task" }).click();
  const dialog = fiona.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Send Anna the budget");
  await dialog.getByLabel("Assignee", { exact: true }).click();
  await fiona.getByRole("option", { name: "Oscar Operations" }).click();
  await dialog.getByRole("button", { name: "Add task" }).click();
  const link = fiona.getByRole("link", { name: /Send Anna the budget/ });
  await expect(link).toBeVisible();
  const ref = (await link.getAttribute("href"))!.split("/").pop()!;

  // Oscar has it on My tasks; Ada, an admin, doesn't find it.
  const oscar = await signIn(browser, "oscar");
  await sidebar(oscar).getByRole("link", { name: "My tasks" }).click();
  await expect(oscar.getByRole("link", { name: /Send Anna the budget/ })).toBeVisible();
  await ada.goto(`/projects/tasks/${ref}`);
  await expect(ada.getByText("This task does not exist")).toBeVisible();

  // Fiona moves it into her project; now everyone sees it there.
  await link.click();
  await expect(fiona.getByText("This task has no project", { exact: false })).toBeVisible();
  await fiona.getByRole("button", { name: "Move to project" }).click();
  await fiona.getByRole("dialog").getByLabel("Project").selectOption({ label: "Donor day" });
  await fiona.getByRole("dialog").getByRole("button", { name: "Move" }).click();
  await expect(fiona.getByText(`${ref} moved to Donor day`)).toBeVisible();
  await expect(fiona.getByRole("link", { name: /Donor day/ })).toBeVisible();
  await ada.goto(`/projects/P-${number}`);
  await expect(ada.getByRole("link", { name: /Send Anna the budget/ })).toBeVisible();

  for (const page of [fiona, oscar, ada]) await page.context().close();
});

test("an AI app changes a task for its person, and the person undoes it", async ({ browser }) => {
  const oscar = await signIn(browser, "oscar");
  await expect(sidebar(oscar).getByRole("link", { name: "Projects" })).toBeVisible();
  const me = await apiCall<{ id: string }>(oscar, "GET", "/me");
  const project = await apiCall<{ number: number }>(oscar, "POST", "/projects", {
    name: "Office move",
    status: "active",
    ownerId: me.id,
    instructions: "Tasks are in English.",
  });
  const projectRef = `P-${project.number}`;

  // A real MCP client: discovery, registration and PKCE by the SDK, consent in Oscar's browser.
  const callback = "http://127.0.0.1:8789/callback";
  const provider = new MemoryProvider(callback);
  const endpoint = new URL(`${APP}/mcp`);
  const first = new Client({ name: "e2e-agent", version: "1.0.0" });
  await expect(
    first.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: provider })),
  ).rejects.toThrow(UnauthorizedError);
  expect(provider.authorizationUrl).toBeDefined();
  await oscar.route("http://127.0.0.1:8789/**", (route) => route.fulfill({ body: "Back in the app" }));
  await oscar.goto(provider.authorizationUrl!.toString());
  await expect(oscar.getByText("change tasks and comments in projects", { exact: false })).toBeVisible();
  await oscar.getByRole("button", { name: "Connect" }).click();
  await oscar.waitForURL(/127\.0\.0\.1:8789\/callback/);
  const code = new URL(oscar.url()).searchParams.get("code");
  expect(code).toBeTruthy();
  const auth = new StreamableHTTPClientTransport(endpoint, { authProvider: provider });
  await auth.finishAuth(code!);

  const client = new Client({ name: "e2e-agent", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { authProvider: provider }));
  const tools = (await client.listTools()).tools.map((tool) => tool.name);
  expect(tools).toEqual(expect.arrayContaining(["get_project", "create_task", "update_task", "add_comment"]));
  expect(tools).not.toContain("delete_task");

  const opened = (await client.callTool({
    name: "get_project",
    arguments: { project: projectRef },
  })) as ToolResult;
  expect(opened.structuredContent).toMatchObject({ instructions: "Tasks are in English.", can_edit: true });
  const created = (await client.callTool({
    name: "create_task",
    arguments: { project: projectRef, title: "Book the movers", assignee: "me", priority: "high" },
  })) as ToolResult;
  expect(created.isError).toBeFalsy();
  const taskRef = String(created.structuredContent!.ref);
  const updated = (await client.callTool({
    name: "update_task",
    arguments: { task: taskRef, status: "in_progress", due_date: "2027-02-01" },
  })) as ToolResult;
  expect(updated.structuredContent).toMatchObject({ changed: true, status: "in_progress" });
  await client.close();

  // In the Hub: the changes show as AI for Oscar, and he undoes the update.
  await oscar.goto(`/projects/tasks/${taskRef}`);
  await expect(oscar.getByRole("heading", { level: 1 })).toContainText("Book the movers");
  await expect(oscar.getByText("AI for Oscar Operations, via E2E Agent")).toHaveCount(2);
  await expect(oscar.getByRole("combobox", { name: "Status" })).toHaveValue("in_progress");
  await undoOf(oscar, "Status: To do → In progress").click();
  await expect(oscar.getByRole("combobox", { name: "Status" })).toHaveValue("todo");

  // Admins see what the app asked.
  const ada = await signIn(browser, "ada");
  await expect(sidebar(ada).getByRole("link", { name: "Projects" })).toBeVisible();
  await ada.goto("/admin/ai-activity");
  await expect(ada.getByText("Created a task")).toBeVisible();
  await expect(ada.getByText("Changed a task")).toBeVisible();

  await oscar.context().close();
  await ada.context().close();
});
