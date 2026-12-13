import { Suspense } from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitSource } from "@hub/shared/api/handbook/git";
import type { AdminSpace, AdminSpaceList } from "@hub/shared/api/handbook/spaces";
import type { Me, PeopleList } from "@hub/shared/api/users";
import { renderWithProviders } from "@/test-utils";
import { AdminSpacesPage, spaceSlugFrom } from "./spaces-page";

const engineering = { id: "9a1b2c3d-4e5f-4a6b-8c7d-000000000001", name: "Engineering" };
const finance = { id: "9a1b2c3d-4e5f-4a6b-8c7d-000000000002", name: "Finance" };

const admin: Me = {
  id: "7d9f3c56-63c4-4a3e-9d1b-000000000001",
  email: "ada@example.org",
  name: "Ada Admin",
  role: "superadmin",
  image: null,
  locale: "en",
  timeZone: "Europe/Berlin",
  teams: [engineering],
  modules: [],
};

const kim = { id: "7d9f3c56-63c4-4a3e-9d1b-000000000002", name: "Kim Example" };
const rita = { id: "7d9f3c56-63c4-4a3e-9d1b-000000000003", name: "Rita Reader" };

const people: PeopleList = {
  items: [kim, rita].map((person) => ({
    ...person,
    email: `${person.name.split(" ")[0]!.toLowerCase()}@example.org`,
    image: null,
    teams: [],
  })),
  teams: [],
};

function space(overrides: Partial<AdminSpace>): AdminSpace {
  return {
    id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000001",
    slug: "it",
    name: "IT",
    description: "",
    archived: false,
    source: "pages",
    access: "everyone",
    teams: [],
    owners: [],
    collection: null,
    git: null,
    updatedAt: "2026-11-17T10:00:00.000Z",
    ...overrides,
  };
}

function gitSource(overrides: Partial<GitSource> = {}): GitSource {
  return {
    repository: "example-org/it-docs",
    url: "https://github.com/example-org/it-docs",
    directory: "docs",
    include: [{ key: "visibility", values: ["public", "staff"] }],
    exclude: [],
    commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
    syncRequestedAt: null,
    checkedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    syncedAt: "2026-12-11T08:00:00.000Z",
    error: null,
    skipped: [],
    ...overrides,
  };
}

function gitSpace(overrides: Partial<AdminSpace> = {}): AdminSpace {
  return space({
    id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000004",
    slug: "it-docs",
    name: "IT docs",
    source: "git",
    git: gitSource(),
    ...overrides,
  });
}

type Reply = { status?: number; body?: unknown };

/** Answers by method and path; records every request. */
function routeFetch(routes: Record<string, Reply>) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    const reply = routes[`${init?.method ?? "GET"} ${url.split("?")[0]}`] ?? {
      status: 500,
      body: { error: { code: "internal_error", message: "No reply" } },
    };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const sent = (fetch: ReturnType<typeof routeFetch>, method: string) =>
  fetch.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([url, init]) => ({
      url,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined,
    }));

function renderPage() {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "/admin/handbook",
    component: () => (
      <Suspense fallback={null}>
        <AdminSpacesPage />
      </Suspense>
    ),
  });
  const spaceRoute = createRoute({ getParentRoute: () => root, path: "/handbook/$space" });
  const settings = createRoute({ getParentRoute: () => root, path: "/handbook/$space/-/settings" });
  const router = createRouter({
    routeTree: root.addChildren([page, spaceRoute, settings]),
    history: createMemoryHistory({ initialEntries: ["/admin/handbook"] }),
  });
  return renderWithProviders(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

describe("AdminSpacesPage", () => {
  it("makes space slugs from names", () => {
    expect(spaceSlugFrom("People & Culture")).toBe("people-culture");
    expect(spaceSlugFrom("A".repeat(60))).toHaveLength(40);
  });

  it("lists every space with who reads and owns it, and links only those the admin reads", async () => {
    const list: AdminSpaceList = {
      items: [
        space({ owners: [kim] }),
        space({
          id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000002",
          slug: "eng",
          name: "Engineering",
          access: "teams",
          teams: [engineering],
        }),
        space({
          id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000003",
          slug: "money",
          name: "Money",
          access: "teams",
          teams: [finance],
          archived: true,
        }),
      ],
      teams: [engineering, finance],
    };
    routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: list },
    });
    renderPage();
    const it = (await screen.findByRole("link", { name: "IT" })).closest("li")!;
    expect(within(it).getByText(/Everyone reads it · Owners: Kim Example/)).toBeInTheDocument();
    expect(within(it).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/handbook/it/-/settings",
    );

    // The admin is in Engineering, so reads that space too.
    const eng = screen.getByRole("link", { name: "Engineering" }).closest("li")!;
    expect(within(eng).getByText(/Read by Engineering · No owners yet/)).toBeInTheDocument();

    // Finance's space: listed to manage, but no way in.
    const money = screen.getByText("Money").closest("li")!;
    expect(within(money).queryByRole("link")).not.toBeInTheDocument();
    expect(within(money).getByText("Archived")).toBeInTheDocument();
    expect(within(money).getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(within(money).queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
  });

  it("creates a space for chosen teams with its owners", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [], teams: [engineering, finance] } },
      "GET /api/v1/people": { body: people },
      "POST /api/v1/handbook/spaces": { body: space({ slug: "it-and-devices", name: "IT and devices" }) },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: "New space" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /^Blank/ })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: /^Everyone/ })).toBeChecked();
    await user.type(within(dialog).getByLabelText("Name"), "IT and devices");
    expect(within(dialog).getByLabelText("Short name for the address")).toHaveValue("it-and-devices");

    await user.click(within(dialog).getByRole("radio", { name: /^Chosen teams/ }));
    await user.click(within(dialog).getByRole("combobox", { name: "Teams" }));
    await user.click(await screen.findByRole("option", { name: "Engineering" }));
    await user.keyboard("{Escape}");

    await user.click(within(dialog).getByRole("combobox", { name: "Owners" }));
    await user.click(await screen.findByRole("option", { name: /Kim Example/ }));
    await user.keyboard("{Escape}");

    await user.click(within(dialog).getByRole("radio", { name: /^IT/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create space" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(fetch, "POST")).toEqual([
      {
        url: "/api/v1/handbook/spaces",
        body: {
          name: "IT and devices",
          slug: "it-and-devices",
          description: "",
          template: "it",
          access: "teams",
          teamIds: [engineering.id],
          ownerIds: [kim.id],
        },
      },
    ]);
  });

  it("shows why the server refused a new space at its field", async () => {
    routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [], teams: [] } },
      "GET /api/v1/people": { body: people },
      "POST /api/v1/handbook/spaces": {
        status: 409,
        body: {
          error: {
            code: "conflict",
            message: "A space with this address exists",
            fields: { slug: "A space with this address exists" },
          },
        },
      },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: "New space" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "IT");
    await user.click(within(dialog).getByRole("button", { name: "Create space" }));
    expect(await within(dialog).findByText("A space with this address exists")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Short name for the address")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("changes who reads a space", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [space({})], teams: [engineering, finance] } },
      "PUT /api/v1/handbook/spaces/it/access": { body: space({ access: "teams", teams: [finance] }) },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Access" }));
    const dialog = await screen.findByRole("dialog", { name: "Who reads “IT”?" });
    await user.click(within(dialog).getByRole("radio", { name: /^Chosen teams/ }));
    await user.click(within(dialog).getByRole("combobox", { name: "Teams" }));
    await user.click(await screen.findByRole("option", { name: "Finance" }));
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(fetch, "PUT")).toEqual([
      { url: "/api/v1/handbook/spaces/it/access", body: { access: "teams", teamIds: [finance.id] } },
    ]);
  });

  it("names a space for bots, shows the name and removes it", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": {
        body: { items: [space({}), gitSpace({ collection: "itkb" })], teams: [] },
      },
      "PUT /api/v1/handbook/spaces/it/collection": { body: space({ collection: "office" }) },
      "PUT /api/v1/handbook/spaces/it-docs/collection": { body: gitSpace() },
    });
    renderPage();
    const user = userEvent.setup();
    expect(await screen.findByText("For bots: itkb")).toBeInTheDocument();
    const [plain, fromGitHub] = screen.getAllByRole("button", { name: "Name for bots" });

    await user.click(plain!);
    let dialog = await screen.findByRole("dialog", { name: "Name of “IT” for bots" });
    expect(within(dialog).getByLabelText("Name for bots")).toHaveValue("");
    await user.type(within(dialog).getByLabelText("Name for bots"), "Office");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(fromGitHub!);
    dialog = await screen.findByRole("dialog", { name: "Name of “IT docs” for bots" });
    expect(within(dialog).getByLabelText("Name for bots")).toHaveValue("itkb");
    await user.clear(within(dialog).getByLabelText("Name for bots"));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    expect(sent(fetch, "PUT")).toEqual([
      { url: "/api/v1/handbook/spaces/it/collection", body: { collection: "office" } },
      { url: "/api/v1/handbook/spaces/it-docs/collection", body: { collection: null } },
    ]);
  });

  it("shows why the server refused a name for bots at its field", async () => {
    routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [space({})], teams: [] } },
      "PUT /api/v1/handbook/spaces/it/collection": {
        status: 422,
        body: {
          error: {
            code: "validation_error",
            message: "Check the fields",
            fields: { collection: "This is the name of a module; choose another" },
          },
        },
      },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Name for bots" }));
    const dialog = await screen.findByRole("dialog", { name: "Name of “IT” for bots" });
    await user.type(within(dialog).getByLabelText("Name for bots"), "handbook");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("This is the name of a module; choose another"),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Name for bots")).toHaveAttribute("aria-invalid", "true");
  });

  it("chooses owners through the members of the space", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [space({ owners: [kim] })], teams: [] } },
      "GET /api/v1/people": { body: people },
      [`PUT /api/v1/handbook/spaces/it/members/${rita.id}`]: { body: { items: [] } },
      [`DELETE /api/v1/handbook/spaces/it/members/${kim.id}`]: { body: { items: [] } },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Owners" }));
    const dialog = await screen.findByRole("dialog", { name: "Owners of “IT”" });
    await user.click(within(dialog).getByRole("button", { name: "Remove: Kim Example" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Owners" }));
    await user.click(await screen.findByRole("option", { name: /Rita Reader/ }));
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(fetch, "PUT")).toEqual([
      { url: `/api/v1/handbook/spaces/it/members/${rita.id}`, body: { role: "owner" } },
    ]);
    expect(sent(fetch, "DELETE")).toEqual([
      { url: `/api/v1/handbook/spaces/it/members/${kim.id}`, body: undefined },
    ]);
  });

  it("creates a space from a GitHub repository with filters", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [], teams: [] } },
      "GET /api/v1/people": { body: people },
      "POST /api/v1/handbook/spaces": { body: gitSpace() },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: "New space" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /^Written in the Hub/ })).toBeChecked();
    await user.type(within(dialog).getByLabelText("Name"), "IT docs");
    await user.click(within(dialog).getByRole("radio", { name: /^A GitHub repository/ }));
    // Pages come from the repository: no template.
    expect(within(dialog).queryByRole("radio", { name: /^Blank/ })).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(/matches an include rule \(or there are none\) and no exclude rule/),
    ).toBeVisible();

    await user.type(within(dialog).getByLabelText("Repository"), "example-org/it-docs");
    await user.type(within(dialog).getByLabelText("Folder (optional)"), "docs");
    await user.click(within(dialog).getByRole("button", { name: "Include: Add rule" }));
    await user.type(within(dialog).getByLabelText("Include 1: Key"), "visibility");
    await user.type(within(dialog).getByLabelText("Include 1: Values, separated by commas"), "public, staff");
    await user.click(within(dialog).getByRole("button", { name: "Exclude: Add rule" }));
    await user.click(within(dialog).getByRole("button", { name: "Exclude: Add rule" }));
    await user.type(within(dialog).getByLabelText("Exclude 1: Key"), "agent.can_answer");
    await user.type(within(dialog).getByLabelText("Exclude 1: Values, separated by commas"), "false");
    // An empty row is no rule.
    expect(within(dialog).getByLabelText("Exclude 2: Key")).toHaveValue("");

    await user.click(within(dialog).getByRole("button", { name: "Create space" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(fetch, "POST")).toEqual([
      {
        url: "/api/v1/handbook/spaces",
        body: {
          name: "IT docs",
          slug: "it-docs",
          description: "",
          access: "everyone",
          teamIds: [],
          ownerIds: [],
          git: {
            repository: "example-org/it-docs",
            directory: "docs",
            include: [{ key: "visibility", values: ["public", "staff"] }],
            exclude: [{ key: "agent.can_answer", values: ["false"] }],
          },
        },
      },
    ]);
  });

  it("shows the server's answer at the rule it refused", async () => {
    routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [], teams: [] } },
      "GET /api/v1/people": { body: people },
      "POST /api/v1/handbook/spaces": {
        status: 422,
        body: {
          error: {
            code: "validation_error",
            message: "Check the highlighted fields",
            fields: { "git.include.0.values": "Add at least one value" },
          },
        },
      },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: "New space" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "IT docs");
    await user.click(within(dialog).getByRole("radio", { name: /^A GitHub repository/ }));
    await user.type(within(dialog).getByLabelText("Repository"), "example-org/it-docs");
    // The first row stays empty, so the refused rule is the second row.
    await user.click(within(dialog).getByRole("button", { name: "Include: Add rule" }));
    await user.click(within(dialog).getByRole("button", { name: "Include: Add rule" }));
    await user.type(within(dialog).getByLabelText("Include 2: Key"), "visibility");
    await user.click(within(dialog).getByRole("button", { name: "Create space" }));
    expect(await within(dialog).findByText("Add at least one value")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Include 2: Values, separated by commas")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(within(dialog).getByLabelText("Include 1: Values, separated by commas")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });

  it("shows the repository and sync of spaces from GitHub, or why the sync failed", async () => {
    routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": {
        body: {
          items: [
            gitSpace(),
            gitSpace({
              id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000005",
              slug: "secret-docs",
              name: "Secret docs",
              git: gitSource({
                repository: "example-org/secret",
                url: "https://github.example.org/example-org/secret",
                directory: "",
                error: "The GitHub App has no access to example-org/secret",
                errorCode: "github_no_access",
                errorDetails: { repository: "example-org/secret" },
              }),
            }),
            gitSpace({
              id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000006",
              slug: "new-docs",
              name: "New docs",
              git: gitSource({ commit: null, checkedAt: null, syncRequestedAt: "2026-12-11T09:59:00.000Z" }),
            }),
          ],
          teams: [],
        },
      },
    });
    renderPage();
    const docs = (await screen.findByRole("link", { name: "IT docs" })).closest("li")!;
    expect(within(docs).getByRole("link", { name: "example-org/it-docs" })).toHaveAttribute(
      "href",
      "https://github.com/example-org/it-docs",
    );
    expect(within(docs).getByText("Folder docs", { exact: false })).toBeInTheDocument();
    expect(within(docs).getByText(/^Last sync /)).toBeInTheDocument();
    expect(within(docs).getByText("commit 1a2b3c4")).toBeInTheDocument();
    expect(within(docs).getByRole("button", { name: "Sync now" })).toBeInTheDocument();
    expect(within(docs).getByRole("button", { name: "Repository" })).toBeInTheDocument();

    // GitHub Enterprise: the server says where the repository is.
    const secret = screen.getByRole("link", { name: "Secret docs" }).closest("li")!;
    expect(within(secret).getByRole("link", { name: "example-org/secret" })).toHaveAttribute(
      "href",
      "https://github.example.org/example-org/secret",
    );
    expect(
      within(secret).getByText("The last sync failed: The GitHub App has no access to example-org/secret"),
    ).toBeInTheDocument();
    expect(within(secret).getByText(/^Last try /)).toBeInTheDocument();
    expect(within(secret).queryByText(/^Last sync /)).not.toBeInTheDocument();

    const fresh = screen.getByRole("link", { name: "New docs" }).closest("li")!;
    expect(within(fresh).getByText("The first sync brings the pages within a minute.")).toBeInTheDocument();

    // Spaces written in the Hub have no repository.
    expect(screen.getAllByRole("button", { name: "Repository" })).toHaveLength(3);
  });

  it("asks for a sync now", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [gitSpace()], teams: [] } },
      "POST /api/v1/handbook/spaces/it-docs/git/sync": {
        status: 202,
        body: gitSource({ syncRequestedAt: "2026-12-11T10:00:00.000Z" }),
      },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sync now" }));
    await waitFor(() =>
      expect(sent(fetch, "POST")).toEqual([{ url: "/api/v1/handbook/spaces/it-docs/git/sync", body: {} }]),
    );
    // The list loads again to show the sync that is due.
    await waitFor(() =>
      expect(
        sent(fetch, "GET").filter(({ url }) => url.startsWith("/api/v1/handbook/admin/spaces")),
      ).toHaveLength(2),
    );
  });

  it("changes the repository, folder and filters of a space from GitHub", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [gitSpace()], teams: [] } },
      "PUT /api/v1/handbook/spaces/it-docs/git": { body: gitSpace() },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Repository" }));
    const dialog = await screen.findByRole("dialog", { name: "Repository of “IT docs”" });
    expect(within(dialog).getByLabelText("Repository")).toHaveValue("example-org/it-docs");
    expect(within(dialog).getByLabelText("Include 1: Values, separated by commas")).toHaveValue(
      "public, staff",
    );
    await user.clear(within(dialog).getByLabelText("Folder (optional)"));
    await user.click(within(dialog).getByRole("button", { name: "Include: Remove rule 1" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent(fetch, "PUT")).toEqual([
      {
        url: "/api/v1/handbook/spaces/it-docs/git",
        body: { repository: "example-org/it-docs", directory: "", include: [], exclude: [] },
      },
    ]);
  });

  it("archives a space after asking", async () => {
    const fetch = routeFetch({
      "GET /api/v1/me": { body: admin },
      "GET /api/v1/handbook/admin/spaces": { body: { items: [space({})], teams: [] } },
      "POST /api/v1/handbook/spaces/it/archive": { body: space({ archived: true }) },
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Archive “IT”?" });
    expect(sent(fetch, "POST")).toEqual([]);
    await user.click(within(confirm).getByRole("button", { name: "Archive" }));
    await waitFor(() =>
      expect(sent(fetch, "POST")).toEqual([{ url: "/api/v1/handbook/spaces/it/archive", body: {} }]),
    );
  });
});
