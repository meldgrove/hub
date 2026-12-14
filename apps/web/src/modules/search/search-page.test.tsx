import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HIGHLIGHT_END, HIGHLIGHT_START, type MemberResults } from "@hub/shared/api/search";
import { UIProvider } from "@/i18n";
import { SearchPage, type SearchParams } from "./search-page";

const options = {
  sources: ["logbook"],
  types: ["decision"],
  teams: [{ id: "87a6d75a-9b2d-4881-b206-ddfc1c225c7e", name: "Engineering" }],
};
const results: MemberResults = {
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
      match: "both",
      date: "2026-11-02T10:00:00.000Z",
      snippet: `Each new ${HIGHLIGHT_START}laptop${HIGHLIGHT_END} may cost up to 1,600 EUR.`,
    },
  ],
};

const empty = { items: [], semantic: false };
function stubSearch(reply: MemberResults) {
  const fetch = vi.fn(async (path: string) => {
    const url = new URL(path, "http://localhost");
    if (url.pathname === "/api/v1/search/filters") return Response.json(options);
    return Response.json(url.searchParams.has("source") ? empty : reply);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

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
    const fetch = stubSearch(results);
    renderWithRouter(<SearchPage query={{ q: "laptop" }} onSearch={vi.fn()} />);

    const result = (await screen.findByRole("link", { name: "Laptop budget per person" })).closest("li")!;
    expect(within(result).getByRole("link", { name: "Laptop budget per person" })).toHaveAttribute(
      "href",
      "/logbook/LB-12",
    );
    expect(within(result).getByText("LB-12")).toBeInTheDocument();
    expect(within(result).getByText("laptop").tagName).toBe("MARK");
    expect(within(result).getByText("Matched by words and meaning")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 result");
    const url = new URL(fetch.mock.calls.find(([path]) => path.includes("/search?"))![0], "http://localhost");
    expect(url.pathname).toBe("/api/v1/search");
    expect(url.searchParams.get("q")).toBe("laptop");
  });

  it("keeps all filters in the request and clears them without clearing the query", async () => {
    const user = userEvent.setup();
    const fetch = stubSearch(results);
    function Page() {
      const [query, setQuery] = useState<SearchParams>({ q: "laptop" });
      return <SearchPage query={query} onSearch={setQuery} />;
    }
    renderWithRouter(<Page />);
    await screen.findByRole("option", { name: "Engineering" });
    await user.selectOptions(screen.getByLabelText("Source"), "logbook");
    await user.selectOptions(screen.getByLabelText("Document type"), "decision");
    await user.selectOptions(screen.getByLabelText("Owning team"), "Engineering");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-03-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-31" } });
    expect(await screen.findByText("Nothing matches “laptop”")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0 results");
    const last = () =>
      Object.fromEntries(new URL(fetch.mock.calls.at(-1)![0], "http://localhost").searchParams);
    expect(last()).toMatchObject({
      q: "laptop",
      type: "decision",
      source: "logbook",
      team: options.teams[0]!.id,
      from: "2026-03-01",
      to: "2026-03-31",
      timeZone: expect.any(String),
    });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-02-01" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Choose an end date");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("Laptop budget per person")).toBeInTheDocument();
    expect(last()).toEqual({ q: "laptop", limit: "50" });
  });

  it("keeps a space typed while its search runs", async () => {
    stubSearch(empty);
    const searched = vi.fn();
    function Page() {
      const [query, setQuery] = useState<SearchParams>({});
      const search = (next: SearchParams) => {
        searched(next.q);
        setQuery(next);
      };
      return <SearchPage query={query} onSearch={search} />;
    }
    renderWithRouter(<Page />);
    const box = await screen.findByRole("searchbox");
    fireEvent.change(box, { target: { value: "budget " } });
    await waitFor(() => expect(searched).toHaveBeenCalledWith("budget"));
    expect(box).toHaveValue("budget ");
  });

  it("keeps a typed date while the router is updating the URL", async () => {
    stubSearch(results);
    renderWithRouter(<SearchPage query={{ q: "laptop" }} onSearch={vi.fn()} />);
    const from = await screen.findByLabelText("From");
    for (const year of ["0002", "0020", "0202", "2026"]) {
      const value = `${year}-03-15`;
      fireEvent.change(from, { target: { value } });
      expect(from).toHaveValue(value);
    }
  });

  it("explains reference matches in German and clearly links to the current decision", async () => {
    const item = {
      ...results.items[0]!,
      match: "reference" as const,
      replaced: { current: { ref: "LB-15", path: "/logbook/LB-15" } },
    };
    stubSearch({ items: [item], semantic: false });
    renderWithRouter(
      <UIProvider locale="de">
        <SearchPage query={{ q: "LB-12" }} onSearch={vi.fn()} />
      </UIProvider>,
    );
    expect(await screen.findByText("Ersetzte Entscheidung")).toBeInTheDocument();
    expect(screen.getByText("Exakte Referenz")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Aktuelle Entscheidung LB-15" })).toHaveAttribute(
      "href",
      "/logbook/LB-15",
    );
    expect(screen.getByRole("status")).toHaveTextContent("1 Ergebnis");
  });

  it("asks for a query first, and says when nothing matches", async () => {
    stubSearch(empty);
    const { unmount } = renderWithRouter(<SearchPage query={{}} onSearch={vi.fn()} />);
    expect(await screen.findByText("What are you looking for?")).toBeInTheDocument();
    unmount();

    renderWithRouter(<SearchPage query={{ q: "zed" }} onSearch={vi.fn()} />);
    expect(await screen.findByText("Nothing matches “zed”")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
