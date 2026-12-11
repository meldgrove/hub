import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportantDecisions as Important } from "@hub/shared/api/logbook";
import type { TaskList } from "@hub/shared/api/proposals";
import { stubFetch } from "@/test-utils";
import { withLinkList } from "./form-fields";
import { ImportantDecisions } from "./important-decisions";
import { LogbookTasks } from "./tasks-page";

/** Renders inside a memory router, for components with links. */
function renderWithRouter(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree: createRootRoute({ component: () => ui }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

// The router restores the scroll position, which jsdom doesn't implement.
beforeEach(() => vi.spyOn(window, "scrollTo").mockImplementation(() => undefined));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ImportantDecisions", () => {
  it("links each large decision of the last two weeks", async () => {
    const body: Important = {
      items: [
        {
          id: "0b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
          number: 3,
          title: "Quarterly planning moves to an offsite",
          summary: "Two days together instead of four afternoons.",
          team: "Operations",
          at: "2026-12-10T09:00:00.000Z",
        },
      ],
    };
    const fetch = stubFetch({ body });
    renderWithRouter(<ImportantDecisions />);

    const link = await screen.findByRole("link", { name: /Quarterly planning moves to an offsite/ });
    expect(link).toHaveAttribute("href", "/logbook/LB-3");
    expect(screen.getByText("Two days together instead of four afternoons.")).toBeInTheDocument();
    expect(new URL(fetch.mock.calls[0]![0], "http://localhost").pathname).toBe("/api/v1/logbook/important");
  });

  it("says when there are none", async () => {
    stubFetch({ body: { items: [] } });
    renderWithRouter(<ImportantDecisions />);
    expect(await screen.findByText("No important decisions in the last two weeks")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the Logbook" })).toHaveAttribute("href", "/logbook");
  });
});

describe("LogbookTasks", () => {
  it("names each task, with counts and due dates", async () => {
    const body: TaskList = {
      items: [
        { key: "a", kind: "questions", number: 4, title: "Tuesdays", count: 1, due: null },
        { key: "b", kind: "go", number: 5, title: "Shared calendar", count: 2, due: "2026-12-17" },
      ],
    };
    stubFetch({ body });
    renderWithRouter(<LogbookTasks />);

    expect(await screen.findByText("1 open question")).toBeInTheDocument();
    expect(screen.getByText("Go needed on version 2")).toBeInTheDocument();
    expect(screen.getByText(/due 17 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Shared calendar/ })).toHaveAttribute("href", "/logbook/LB-5");
  });
});

describe("withLinkList", () => {
  it("turns the links text into a list of addresses", () => {
    expect(withLinkList({ title: "x", links: " https://example.org/a \n\nhttps://example.org/b\n" })).toEqual(
      {
        title: "x",
        links: ["https://example.org/a", "https://example.org/b"],
      },
    );
    expect(withLinkList({ links: ["https://example.org"] })).toEqual({ links: ["https://example.org"] });
  });
});
