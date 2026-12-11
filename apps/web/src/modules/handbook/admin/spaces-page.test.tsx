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
  role: "admin",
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
    access: "everyone",
    teams: [],
    owners: [],
    updatedAt: "2026-11-17T10:00:00.000Z",
    ...overrides,
  };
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
