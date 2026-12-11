import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSetSummary } from "@hub/shared/api/handbook/changes";
import type { SpaceSummary } from "@hub/shared/api/handbook/spaces";
import { renderWithProviders } from "@/test-utils";
import { HandbookTasks } from "./tasks";

function space(slug: string, overrides: Partial<SpaceSummary> = {}): SpaceSummary {
  return {
    id: `0b5a3e5e-3c1f-4d8e-9f3a-${slug.padStart(12, "0")}`,
    slug,
    name: slug.toUpperCase(),
    description: "",
    archived: false,
    source: "pages",
    access: "everyone",
    teams: [],
    pageCount: 1,
    myRole: null,
    updatedAt: "2026-11-17T10:00:00.000Z",
    ...overrides,
  };
}

function changeSet(number: number, slug: string, clientName: string | null = null): ChangeSetSummary {
  return {
    id: `1c6d7e2f-2a3b-4c4d-9e5f-${String(number).padStart(12, "0")}`,
    number,
    space: { slug, name: slug.toUpperCase() },
    title: `Change ${number}`,
    status: "in_review",
    author: { id: null, name: "Rita Reader", email: "rita@example.org" },
    clientName,
    pages: 1,
    createdAt: "2026-11-17T10:00:00.000Z",
    updatedAt: "2026-11-17T10:00:00.000Z",
    mergedAt: null,
  };
}

function stub(spaces: SpaceSummary[], changeSets: ChangeSetSummary[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url.startsWith("/api/v1/handbook/spaces") ? { items: spaces } : { items: changeSets };
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    }),
  );
}

function renderTasks() {
  const root = createRootRoute({ component: HandbookTasks });
  const changes = createRoute({ getParentRoute: () => root, path: "/handbook/changes" });
  const changeSetRoute = createRoute({ getParentRoute: () => root, path: "/handbook/changes/$number" });
  const router = createRouter({
    routeTree: root.addChildren([changes, changeSetRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return renderWithProviders(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

describe("HandbookTasks", () => {
  it("lists change sets in review in the spaces the person edits", async () => {
    stub(
      [space("it", { myRole: "editor" }), space("hr"), space("old", { myRole: "owner", archived: true })],
      [changeSet(3, "it", "Claude"), changeSet(4, "hr"), changeSet(5, "old")],
    );
    renderTasks();
    expect(await screen.findByRole("link", { name: "#3 Change 3" })).toHaveAttribute(
      "href",
      "/handbook/changes/3",
    );
    expect(screen.getByText(/IT · Rita Reader via Claude/)).toBeInTheDocument();
    expect(screen.queryByText(/Change 4/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Change 5/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All change sets" })).toHaveAttribute(
      "href",
      "/handbook/changes?status=in_review",
    );
  });

  it("stays hidden for people who review nothing", async () => {
    stub([space("it"), space("old", { myRole: "owner", archived: true })], [changeSet(3, "it")]);
    const { container } = renderTasks();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container).toBeEmptyDOMElement();
  });
});
