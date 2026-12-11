import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HIGHLIGHT_END, HIGHLIGHT_START, type SearchResults } from "@hub/shared/api/search";
import { stubFetch } from "@/test-utils";
import { SearchPage } from "./search-page";

const results: SearchResults = {
  semantic: true,
  items: [
    {
      id: "logbook:0b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      source: "logbook",
      type: "decision",
      ref: "LB-12",
      title: "Laptop budget per person",
      path: "/logbook/LB-12",
      status: "decided",
      date: "2026-11-02T10:00:00.000Z",
      snippet: `Each new ${HIGHLIGHT_START}laptop${HIGHLIGHT_END} may cost up to 1,600 EUR.`,
    },
  ],
};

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

describe("SearchPage", () => {
  it("shows documents with their reference, link and the words that matched", async () => {
    const fetch = stubFetch({ body: results });
    renderWithRouter(<SearchPage q="laptop" onSearch={vi.fn()} />);

    const result = (await screen.findByRole("link", { name: "Laptop budget per person" })).closest("li")!;
    expect(within(result).getByRole("link", { name: "Laptop budget per person" })).toHaveAttribute(
      "href",
      "/logbook/LB-12",
    );
    expect(within(result).getByText("LB-12")).toBeInTheDocument();
    expect(within(result).getByText("laptop").tagName).toBe("MARK");
    expect(screen.getByRole("status")).toHaveTextContent("Also by meaning");
    expect(screen.getByRole("status")).toHaveTextContent("1 result");
    const url = new URL(fetch.mock.calls[0]![0], "http://localhost");
    expect(url.pathname).toBe("/api/v1/search");
    expect(url.searchParams.get("q")).toBe("laptop");
  });

  it("asks for a query first, and offers people when nothing matches", async () => {
    stubFetch({ body: { items: [], semantic: false } });
    const { unmount } = renderWithRouter(<SearchPage q="" onSearch={vi.fn()} />);
    expect(await screen.findByText("What are you looking for?")).toBeInTheDocument();
    unmount();

    renderWithRouter(<SearchPage q="zed" onSearch={vi.fn()} />);
    expect(await screen.findByText("Nothing matches “zed”")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Search people for “zed”" })).toHaveAttribute(
      "href",
      "/people?q=zed",
    );
  });
});
