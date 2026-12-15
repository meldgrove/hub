import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Space, SpaceMember } from "@hub/shared/api/handbook/spaces";
import type { Me, PeopleList } from "@hub/shared/api/users";
import { SettingsPage } from "./settings-page";

function space(overrides: Partial<Space> = {}): Space {
  return {
    id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000001",
    slug: "it",
    name: "IT",
    description: "Laptops and accounts.",
    archived: false,
    source: "pages",
    access: "everyone",
    teams: [],
    pageCount: 3,
    myRole: "owner",
    updatedAt: "2026-11-17T10:00:00.000Z",
    properties: [],
    pageTypes: [],
    abilities: {
      editLive: true,
      review: true,
      manage: true,
      manageOwners: false,
      propose: true,
      seeDrafts: true,
      readOnly: false,
    },
    openChangeSets: 0,
    createdAt: "2026-11-01T10:00:00.000Z",
    git: null,
    ...overrides,
  };
}

function renderSettings(client: QueryClient) {
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/handbook/$space/-/settings",
    component: () => <SettingsPage space="it" />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/handbook/it/-/settings"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

/** Refetches the space and lets React render the answer (queries notify on a timer). */
async function refetchSpace(client: QueryClient) {
  await act(() => client.refetchQueries({ queryKey: ["handbook", "space", "it"] }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

describe("space settings", () => {
  it("keeps unsaved text when the space changes elsewhere", async () => {
    let current = space();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = url.split("?")[0];
        const body = path === "/api/v1/handbook/spaces/it" ? current : { items: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderSettings(client);
    const description = await screen.findByLabelText("Description");
    await userEvent.clear(description);
    await userEvent.type(description, "Laptops, phones and accounts.");

    // Someone saves a page of the space: the space's updatedAt moves, nothing the card edits.
    current = space({ updatedAt: "2026-11-17T11:00:00.000Z" });
    await refetchSpace(client);
    expect(screen.getByLabelText("Description")).toHaveValue("Laptops, phones and accounts.");

    // Someone saves a new description: the card shows it.
    current = space({ updatedAt: "2026-11-17T12:00:00.000Z", description: "Everything IT." });
    await refetchSpace(client);
    expect(screen.getByLabelText("Description")).toHaveValue("Everything IT.");
  });

  it("keeps unsaved text when reading the space again fails", async () => {
    let status = 200;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = url.split("?")[0];
        const body = path === "/api/v1/handbook/spaces/it" ? space() : { items: [] };
        return new Response(JSON.stringify(status === 200 ? body : null), { status });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderSettings(client);
    await userEvent.type(await screen.findByLabelText("Description"), " And phones.");
    status = 502;
    await refetchSpace(client);
    expect(client.getQueryState(["handbook", "space", "it"])?.status).toBe("error");
    expect(screen.getByLabelText("Description")).toHaveValue("Laptops and accounts. And phones.");
  });

  it("adds what a template has and the space doesn't", async () => {
    const ownPolicy = { key: "policy", label: "Rule", template: "", requiredProperties: [] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = url.split("?")[0];
        const body =
          path === "/api/v1/handbook/spaces/it" ? space({ pageTypes: [ownPolicy] }) : { items: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    renderSettings(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    expect(await screen.findByText("Adds the page types Overview, How-to, Reference.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add to this space" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/handbook/spaces/it"),
        expect.objectContaining({ method: "PATCH" }),
      ),
    );
    const patch = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH")!;
    const body = JSON.parse(patch[1]!.body as string) as { pageTypes: { key: string }[]; properties?: [] };
    expect(body.pageTypes.map((pageType) => pageType.key)).toEqual([
      "policy",
      "overview",
      "how-to",
      "reference",
    ]);
    // Properties don't change: not sent, so a list saved meanwhile elsewhere stays.
    expect(body).not.toHaveProperty("properties");
  });

  it("asks to save page type edits before a template adds page types", async () => {
    const ownPolicy = {
      key: "policy",
      label: "Rule",
      template: "",
      requiredProperties: ["owner", "reviewed"],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = url.split("?")[0];
        const body =
          path === "/api/v1/handbook/spaces/it" ? space({ pageTypes: [ownPolicy] }) : { items: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    renderSettings(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const rule = await screen.findByRole("group", { name: "Rule" });
    await userEvent.type(within(rule).getByLabelText("Label"), "s");
    expect(screen.getByText(/Save or undo your changes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to this space" })).toBeDisabled();

    // Undone: nothing would be lost.
    await userEvent.type(within(rule).getByLabelText("Label"), "{Backspace}");
    expect(screen.queryByText(/Save or undo your changes/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to this space" })).toBeEnabled();

    // A required property unchecked and checked again is no change either.
    await userEvent.click(within(rule).getByRole("checkbox", { name: "Owner" }));
    expect(screen.getByRole("button", { name: "Add to this space" })).toBeDisabled();
    await userEvent.click(within(rule).getByRole("checkbox", { name: "Owner" }));
    expect(screen.getByRole("button", { name: "Add to this space" })).toBeEnabled();
  });

  it("keeps the key of a saved page type when its label changes", async () => {
    const overview = { key: "overview", label: "Overview", template: "", requiredProperties: [] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = url.split("?")[0];
        const body = path === "/api/v1/handbook/spaces/it" ? space({ pageTypes: [overview] }) : { items: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    renderSettings(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const saved = await screen.findByRole("group", { name: "Overview" });
    await userEvent.type(within(saved).getByLabelText("Label"), " page");
    expect(within(saved).getByLabelText("Key")).toHaveValue("overview");

    // A new page type's key follows its label.
    await userEvent.click(screen.getByRole("button", { name: "Add page type" }));
    const added = screen.getAllByRole("group", { name: "Add page type" }).at(-1)!;
    await userEvent.type(within(added).getByLabelText("Label"), "Meeting notes");
    expect(within(added).getByLabelText("Key")).toHaveValue("meeting-notes");
  });
  it("shows who reads the space and lets owners add editors, not owners", async () => {
    const kim: SpaceMember = {
      userId: "7d9f3c56-63c4-4a3e-9d1b-000000000002",
      name: "Kim Example",
      email: "kim@example.org",
      role: "owner",
    };
    const rita = {
      id: "7d9f3c56-63c4-4a3e-9d1b-000000000003",
      name: "Rita Reader",
      email: "rita@example.org",
    };
    const me: Me = {
      id: kim.userId,
      email: kim.email,
      name: kim.name,
      role: "member",
      image: null,
      locale: "en",
      timeZone: "Europe/Berlin",
      teams: [],
      modules: [],
    };
    const people: PeopleList = {
      items: [
        { id: kim.userId, name: kim.name, email: kim.email, image: null, teams: [] },
        { ...rita, image: null, teams: [] },
      ],
      teams: [],
    };
    const engineering = { id: "9a1b2c3d-4e5f-4a6b-8c7d-000000000001", name: "Engineering" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = `${init?.method ?? "GET"} ${url.split("?")[0]}`;
        const body = {
          "GET /api/v1/me": me,
          "GET /api/v1/handbook/spaces/it": space({ access: "teams", teams: [engineering] }),
          "GET /api/v1/handbook/spaces/it/members": { items: [kim] },
          "GET /api/v1/people": people,
          [`PUT /api/v1/handbook/spaces/it/members/${rita.id}`]: { items: [] },
        }[path] ?? { items: [] };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    renderSettings(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    expect(await screen.findByText("Engineering")).toBeInTheDocument();
    expect(screen.getByText("Admins choose who reads a space.")).toBeInTheDocument();

    // Only admins choose owners: the owner's row is locked for an owner.
    expect(await screen.findByRole("combobox", { name: "Role of Kim Example" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove Kim Example" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Role" })).toHaveTextContent("Editor");

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Person" }));
    expect(await screen.findByRole("option", { name: /Rita Reader/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Kim Example/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /Rita Reader/ }));
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `/api/v1/handbook/spaces/it/members/${rita.id}`,
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ role: "editor" }) }),
      ),
    );
  });

  it("shows a space from GitHub's repository instead of properties and page types", async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      const body =
        path === "/api/v1/handbook/spaces/it"
          ? space({
              source: "git",
              abilities: {
                ...space().abilities,
                editLive: false,
                review: false,
                propose: false,
                readOnly: true,
              },
              git: {
                repository: "example-org/it-docs",
                url: "https://github.com/example-org/it-docs",
                directory: "docs",
                include: [{ key: "visibility", values: ["public", "staff"] }],
                exclude: [],
                commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
                syncRequestedAt: null,
                checkedAt: "2026-11-17T10:00:00.000Z",
                syncedAt: "2026-11-17T10:00:00.000Z",
                error: null,
                skipped: [],
              },
            })
          : { items: [] };
      return new Response(JSON.stringify(body), {
        status: init?.method === "POST" ? 202 : 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetch);
    renderSettings(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    expect(await screen.findByText("This space comes from GitHub")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "example-org/it-docs" })).toHaveAttribute(
      "href",
      "https://github.com/example-org/it-docs",
    );
    expect(screen.getByText("visibility = public, staff")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("IT");
    expect(screen.queryByText("Properties")).toBeNull();
    expect(screen.queryByText("Page types")).toBeNull();
    expect(screen.queryByText("Add from a template")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/v1/handbook/spaces/it/git/sync",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });
});
