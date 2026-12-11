import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskList } from "@hub/shared/api/proposals";
import { stubFetch } from "@/test-utils";
import { withLinkList } from "./form-fields";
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
