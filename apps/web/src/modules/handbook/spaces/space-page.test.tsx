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
import type { PageSummary } from "@hub/shared/api/handbook/pages";
import type { Space } from "@hub/shared/api/handbook/spaces";
import { renderWithProviders } from "@/test-utils";
import { SpacePage } from "./space-page";

const reader = {
  editLive: false,
  review: false,
  manage: false,
  manageOwners: false,
  propose: false,
  seeDrafts: false,
  readOnly: true,
};

const source: GitSource = {
  repository: "example-org/it-docs",
  url: "https://github.com/example-org/it-docs",
  directory: "docs",
  include: [],
  exclude: [],
  commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
  syncRequestedAt: null,
  checkedAt: "2026-12-11T09:00:00.000Z",
  syncedAt: "2026-12-11T09:00:00.000Z",
};

function space(overrides: Partial<Space> = {}): Space {
  return {
    id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000004",
    slug: "it-docs",
    name: "IT docs",
    description: "How-tos from the IT repository.",
    archived: false,
    source: "git",
    access: "everyone",
    teams: [],
    pageCount: 1,
    myRole: null,
    updatedAt: "2026-12-11T09:00:00.000Z",
    properties: [],
    pageTypes: [],
    abilities: reader,
    openChangeSets: 0,
    createdAt: "2026-12-01T09:00:00.000Z",
    git: source,
    ...overrides,
  };
}

const home: PageSummary = {
  id: "0b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b",
  space: "it-docs",
  parentId: null,
  path: "home",
  title: "IT docs",
  description: "",
  type: null,
  status: "active",
  tags: [],
  position: 0,
  revision: 1,
  updatedAt: "2026-12-11T09:00:00.000Z",
};

/** Answers the space, its tree and its recent changes; records every request. */
function serve(current: Space, tree: PageSummary[] = [home]) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.split("?")[0];
    const body =
      init?.method === "POST"
        ? { ...source, syncRequestedAt: "2026-12-11T10:00:00.000Z" }
        : path === "/api/v1/handbook/spaces/it-docs"
          ? current
          : path === "/api/v1/handbook/spaces/it-docs/tree"
            ? { items: tree }
            : { items: [] };
    return new Response(JSON.stringify(body), {
      status: init?.method === "POST" ? 202 : 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function renderSpace() {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "/handbook/$space",
    component: () => <SpacePage space="it-docs" />,
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/handbook/it-docs"] }),
  });
  return renderWithProviders(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

describe("a space from GitHub", () => {
  it("tells readers where its pages come from and offers no changes", async () => {
    serve(space());
    renderSpace();
    const notice = await screen.findByRole("note");
    expect(notice).toHaveTextContent(
      "This space comes from GitHub: example-org/it-docs. Change its pages there.",
    );
    expect(within(notice).getByRole("link", { name: "example-org/it-docs" })).toHaveAttribute(
      "href",
      "https://github.com/example-org/it-docs",
    );
    expect(within(notice).getByText(/^Last sync /)).toBeInTheDocument();
    expect(within(notice).queryByRole("button", { name: "Sync now" })).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "IT docs" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Suggest a new page" })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Download as Markdown files" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Trash" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Suggest a new page" })).not.toBeInTheDocument();
  });

  it("lets its owners sync it now and see why the last sync failed", async () => {
    const fetch = serve(
      space({
        myRole: "owner",
        abilities: { ...reader, manage: true, seeDrafts: true },
        git: {
          ...source,
          error: "The GitHub App has no access to example-org/it-docs",
          errorCode: "github_no_access",
          errorDetails: { repository: "example-org/it-docs" },
          skipped: [{ file: "docs/broken.md", reason: "The frontmatter is not YAML" }],
        },
      }),
    );
    renderSpace();
    const notice = await screen.findByRole("note");
    expect(
      within(notice).getByText("The last sync failed: The GitHub App has no access to example-org/it-docs"),
    ).toBeInTheDocument();
    expect(within(notice).getByText("1 file could not become a page")).toBeInTheDocument();

    await userEvent.click(within(notice).getByRole("button", { name: "Sync now" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/v1/handbook/spaces/it-docs/git/sync",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("waits for the first sync without asking readers to suggest pages", async () => {
    serve(
      space({
        pageCount: 0,
        git: { ...source, commit: null, checkedAt: null, syncRequestedAt: "2026-12-11T09:59:00.000Z" },
      }),
      [],
    );
    renderSpace();
    expect(
      await screen.findByText("The first sync brings the pages from GitHub, usually within a minute."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/You can suggest one/)).not.toBeInTheDocument();
  });
});
