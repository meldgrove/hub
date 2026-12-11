import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RevisionSummary } from "@hub/shared/api/handbook/pages";
import { renderWithProviders } from "@/test-utils";
import { RecentChanges } from "../page/recent-changes";
import { RevisionMeta } from "./history-page";

function revision(overrides: Partial<RevisionSummary> = {}): RevisionSummary {
  return {
    number: 2,
    kind: "save",
    path: "network/vpn",
    title: "VPN",
    author: { id: null, name: "Ada", email: "ada@example.org" },
    via: "web",
    clientName: null,
    changeSet: null,
    message: null,
    added: 1,
    removed: 0,
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...overrides,
  };
}

/** A sync from GitHub: no person, the commit as its note. */
const fromGitHub = revision({ author: null, via: "git", clientName: "GitHub", message: "Commit 1a2b3c4" });

afterEach(() => vi.unstubAllGlobals());

describe("who made a revision", () => {
  it("names the person and the AI app", () => {
    render(<RevisionMeta revision={revision({ via: "mcp", clientName: "Claude" })} />);
    expect(screen.getByText("Ada via Claude")).toBeInTheDocument();
  });

  it("says a sync from GitHub made it", () => {
    render(<RevisionMeta revision={fromGitHub} />);
    expect(screen.getByText("by GitHub")).toBeInTheDocument();
  });

  it("says so among the recent changes too", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              items: [
                {
                  page: {
                    id: "0b7f9d2e-3c4a-4e5f-8a6b-7c8d9e0f1a2b",
                    space: "it",
                    path: "network/vpn",
                    title: "VPN",
                  },
                  revision: fromGitHub,
                },
              ],
            }),
            { headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const root = createRootRoute();
    const page = createRoute({ getParentRoute: () => root, path: "/", component: () => <RecentChanges /> });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    renderWithProviders(<RouterProvider router={router} />);
    expect(await screen.findByText(/^edited · by GitHub ·/)).toBeInTheDocument();
  });
});
