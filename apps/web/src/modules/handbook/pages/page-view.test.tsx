import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Page } from "@hub/shared/api/handbook/pages";
import type { Space } from "@hub/shared/api/handbook/spaces";
import { openApp, startServer } from "@/test-app";
import { PageView } from "./page-view";

const abilities = {
  editLive: true,
  review: true,
  manage: false,
  manageOwners: false,
  propose: true,
  seeDrafts: true,
  readOnly: false,
};

const space: Space = {
  id: "5f0c2a52-7f4a-4f0f-9a37-1f2d3c4b5a69",
  slug: "it",
  name: "IT",
  description: "",
  archived: false,
  source: "pages",
  access: "everyone",
  teams: [],
  pageCount: 2,
  myRole: "editor",
  updatedAt: "2026-11-17T09:00:00.000Z",
  properties: [{ key: "systems", label: "Systems", type: "list", options: [], required: false, help: "" }],
  pageTypes: [{ key: "workflow", label: "Workflow", template: "", requiredProperties: [] }],
  abilities,
  openChangeSets: 0,
  createdAt: "2026-11-01T09:00:00.000Z",
  git: null,
};

function page(overrides: Partial<Page> = {}): Page {
  return {
    id: "0b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b",
    space: "it",
    spaceName: "IT",
    path: "network/vpn",
    parentId: null,
    position: 0,
    title: "VPN",
    description: "Connect from home.",
    status: "deprecated",
    type: "workflow",
    tags: ["network"],
    revision: 3,
    updatedAt: "2026-11-17T09:00:00.000Z",
    markdown: "---\ntitle: VPN\n---\n\n# VPN\n\nUse the [laptop guide](../laptop).\n",
    body: "# VPN\n\nUse the [laptop guide](../laptop).\n",
    properties: { title: "VPN", systems: ["Firewall", "Laptop"], replaced_by: "remote-access" },
    createdAt: "2026-11-01T09:00:00.000Z",
    updatedBy: { id: null, name: "Ada", email: "ada@example.org" },
    breadcrumbs: [
      { id: "1b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b", space: "it", path: "network", title: "Network" },
    ],
    children: [],
    backlinks: [
      { id: "2b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b", space: "hr", path: "start", title: "First day" },
    ],
    lock: { user: { id: null, name: "Kim", email: null }, since: "2026-11-17T09:30:00.000Z", mine: false },
    draft: null,
    changeSets: [{ number: 4, title: "New VPN address", status: "in_review" }],
    gitFileUrl: null,
    abilities,
    ...overrides,
  };
}

function render404(reply: Page, spaceReply: Space = space) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.split("?")[0];
      const body = path === "/api/v1/handbook/spaces/it" ? spaceReply : reply;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({ component: () => <Outlet /> });
  const view = createRoute({
    getParentRoute: () => root,
    path: "/handbook/$space/$",
    component: () => <PageView space="it" path="network/vpn" />,
  });
  const router = createRouter({
    routeTree: root.addChildren([view]),
    history: createMemoryHistory({ initialEntries: ["/handbook/it/network/vpn"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("PageView", () => {
  it("shows the page with its properties, notices and links for editors", async () => {
    render404(page());
    expect(await screen.findByRole("heading", { level: 1, name: "VPN" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      "/handbook/pages/0b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b/edit",
    );
    expect(screen.getByRole("link", { name: "Suggest an edit" })).toHaveAttribute(
      "href",
      "/handbook/pages/0b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b/edit?changeSet=new",
    );
    expect(screen.getByText(/Kim started editing this page/)).toBeInTheDocument();
    expect(screen.getByText(/This page is deprecated./)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "remote-access" })[0]).toHaveAttribute(
      "href",
      "/handbook/it/network/remote-access",
    );
    expect(screen.getByRole("link", { name: "#4 New VPN address" })).toHaveAttribute(
      "href",
      "/handbook/changes/4",
    );
    expect(await screen.findByText("Firewall, Laptop")).toBeInTheDocument();
    expect(screen.getByText("Systems")).toBeInTheDocument();
    expect(screen.getByText("Workflow")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "laptop guide" })).toHaveAttribute("href", "/handbook/it/laptop");
    expect(screen.getByRole("link", { name: "First day" })).toHaveAttribute("href", "/handbook/hr/start");
    // The title heading in the body is not shown twice.
    expect(screen.getAllByRole("heading", { name: "VPN" })).toHaveLength(1);
    // Only pages from GitHub link to a file there.
    expect(screen.queryByRole("link", { name: "Open the file on GitHub" })).toBeNull();
  });

  it("reads like an article: byline, contents of the text, tags and pages below", async () => {
    render404(
      page({
        status: "active",
        lock: null,
        changeSets: [],
        tags: ["network", "remote"],
        markdown:
          "---\ntitle: VPN\nowner: kim@example.org\nreviewed: 2026-10-01\n---\n\n## Connect\n\nText.\n\n## Disconnect\n\nText.\n",
        properties: { title: "VPN", owner: "kim@example.org", reviewed: "2026-10-01" },
        children: [
          {
            id: "3b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b",
            space: "it",
            path: "network/vpn/mac",
            parentId: null,
            position: 0,
            title: "VPN on a Mac",
            description: "The client for macOS.",
            status: "active",
            type: null,
            tags: [],
            revision: 1,
            updatedAt: "2026-11-17T09:00:00.000Z",
          },
        ],
        backlinks: [],
      }),
    );
    // The owner in the byline (and again among the facts at the end).
    expect(await screen.findByText("Owned by")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "kim@example.org" })[0]).toHaveAttribute(
      "href",
      "mailto:kim@example.org",
    );
    expect(screen.getByText(/1 min read · Reviewed 1 Oct 2026/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "remote" })).toHaveAttribute("href", "/handbook/tags/remote");
    expect(screen.getByRole("link", { name: /VPN on a Mac/ })).toHaveAttribute(
      "href",
      "/handbook/it/network/vpn/mac",
    );
    // The contents list the text's sections only, not the page's own parts at its end.
    const contents = screen.getByRole("navigation", { name: "On this page" });
    expect(
      within(contents)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Connect", "Disconnect"]);
    // No backlinks: no empty section.
    expect(screen.queryByRole("heading", { name: "Linked from" })).toBeNull();
  });

  it("shows a page of a space from GitHub with where it changes, and no way to change it here", async () => {
    const fromGitHub = { ...abilities, editLive: false, review: false, propose: false, readOnly: true };
    render404(
      page({
        abilities: fromGitHub,
        status: "active",
        lock: null,
        changeSets: [],
        updatedBy: null,
        gitFileUrl: "https://github.com/example-org/it-docs/blob/main/docs/network/vpn.md",
      }),
      {
        ...space,
        source: "git",
        properties: [],
        pageTypes: [],
        abilities: fromGitHub,
        git: {
          repository: "example-org/it-docs",
          url: "https://github.com/example-org/it-docs",
          directory: "docs",
          include: [],
          exclude: [],
          commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
          syncRequestedAt: null,
          checkedAt: "2026-11-17T09:00:00.000Z",
          syncedAt: "2026-11-17T09:00:00.000Z",
        },
      },
    );
    const notice = await screen.findByRole("note");
    expect(notice).toHaveTextContent(
      "This space comes from GitHub: example-org/it-docs. Change its pages there.",
    );
    expect(within(notice).queryByRole("button", { name: "Sync now" })).toBeNull();
    expect(screen.getByText(/Updated .* from GitHub/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Suggest an edit" })).toBeNull();
    // History and the Markdown file stay, and the page links to its file.
    expect(screen.getAllByRole("link", { name: "History" }).length).toBeGreaterThan(0);
    const file = screen.getByRole("link", { name: "Open the file on GitHub" });
    expect(file).toHaveAttribute(
      "href",
      "https://github.com/example-org/it-docs/blob/main/docs/network/vpn.md",
    );
    expect(file).toHaveAttribute("target", "_blank");

    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Download the Markdown file" })).toBeInTheDocument();
    for (const action of ["New page below", "Move or rename", "Delete"]) {
      expect(screen.queryByRole("menuitem", { name: action })).toBeNull();
    }
  });

  it("shows the new text once a sync its owner asked for changed the page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const owner = {
      ...abilities,
      editLive: false,
      review: false,
      propose: false,
      readOnly: true,
      manage: true,
    };
    const git = {
      repository: "example-org/it-docs",
      url: "https://github.com/example-org/it-docs",
      directory: "docs",
      include: [],
      exclude: [],
      commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
      syncRequestedAt: "2026-11-17T10:00:00.000Z",
      checkedAt: "2026-11-17T09:00:00.000Z",
      syncedAt: "2026-11-17T09:00:00.000Z",
    };
    const reply = page({ abilities: owner, status: "active", lock: null, changeSets: [], updatedBy: null });
    const spaceReply: Space = { ...space, source: "git", abilities: owner, git };
    render404(reply, spaceReply);
    expect(await screen.findByText(/A sync runs within a minute/)).toBeInTheDocument();
    expect(screen.queryByText("Connect with the new client.")).toBeNull();

    // The worker synced: the space and the page changed.
    spaceReply.git = { ...git, syncRequestedAt: null, syncedAt: "2026-11-17T10:00:30.000Z" };
    reply.body = "# VPN\n\nConnect with the new client.\n";
    reply.markdown = `---\ntitle: VPN\n---\n\n${reply.body}`;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await screen.findByText("Connect with the new client.")).toBeInTheDocument();
    expect(screen.queryByText(/A sync runs within a minute/)).toBeNull();
    vi.useRealTimers();
  });

  it("offers no sync of an archived space from GitHub", async () => {
    const owner = {
      ...abilities,
      editLive: false,
      review: false,
      propose: false,
      readOnly: true,
      manage: true,
    };
    render404(page({ abilities: owner, status: "active", lock: null, changeSets: [], updatedBy: null }), {
      ...space,
      source: "git",
      archived: true,
      abilities: owner,
      git: {
        repository: "example-org/it-docs",
        url: "https://github.com/example-org/it-docs",
        directory: "docs",
        include: [],
        exclude: [],
        commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
        syncRequestedAt: null,
        checkedAt: "2026-11-17T09:00:00.000Z",
        syncedAt: "2026-11-17T09:00:00.000Z",
      },
    });
    const notice = await screen.findByRole("note");
    expect(within(notice).queryByRole("button", { name: "Sync now" })).toBeNull();
  });

  it("no longer shows a page that was just deleted", async () => {
    let deleted = false;
    const reply = page({ status: "active", lock: null, changeSets: [], updatedBy: null });
    const server = startServer({
      "GET /handbook/spaces/it": () => ({ body: space }),
      "GET /handbook/spaces/it/tree": () => ({ body: { items: [] } }),
      [`DELETE /handbook/pages/${reply.id}`]: () => {
        deleted = true;
        return { status: 204 };
      },
    });
    const find = () =>
      deleted ? { status: 404, body: { error: { code: "not_found", message: "No" } } } : null;
    server.routes["GET /handbook/spaces/it/pages/by-path"] = () => find() ?? { body: reply };
    const { router } = openApp(`/handbook/it/${reply.path}`);
    await userEvent.click(await screen.findByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(router.state.location.pathname).not.toBe(`/handbook/it/${reply.path}`));
    act(() => router.history.back());
    await waitFor(() => expect(router.state.location.pathname).toBe(`/handbook/it/${reply.path}`));
    expect(await screen.findByText("This page doesn't exist")).toBeInTheDocument();
  });

  it("offers readers only a suggestion", async () => {
    render404(page({ abilities: { ...abilities, editLive: false, review: false }, lock: null }));
    expect(await screen.findByRole("link", { name: "Suggest an edit" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  });
});
