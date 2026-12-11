import { Suspense, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plusDays, type AgendaItem, type AgendaPart } from "@hub/shared/api/agenda";
import type { Me } from "@hub/shared/api/users";
import { ModulesContext, type WebModule } from "@/app/modules";
import { NeedsYouCard } from "./needs-you";

const today = "2026-12-08";

const me: Me = {
  id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10",
  email: "kim@example.org",
  name: "Kim Example",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "Europe/Berlin",
  teams: [],
  modules: ["logbook", "projects", "connections"],
};

const labels = (name: string) => ({ en: name, de: name });
const Icon = () => <svg />;
const modules: WebModule[] = [
  {
    id: "logbook",
    name: labels("Logbook"),
    description: labels("Logbook"),
    agenda: [
      {
        source: "logbook",
        name: labels("Logbook"),
        icon: Icon,
        Title: ({ item }) => <>Feedback requested: {item.title}</>,
      },
    ],
  },
  {
    id: "projects",
    name: labels("Projects"),
    description: labels("Projects"),
    agenda: [{ source: "projects", name: labels("Projects"), icon: Icon }],
  },
  {
    id: "connections",
    name: labels("Connections"),
    description: labels("Connections"),
    agenda: [
      {
        source: "notion",
        name: labels("Notion"),
        icon: Icon,
        State: ({ state }) => <p>Notion is {state}</p>,
        staleTime: 2 * 60_000,
      },
    ],
  },
  // Off: its source is never asked.
  {
    id: "handbook",
    name: labels("Handbook"),
    description: labels("Handbook"),
    agenda: [{ source: "handbook", name: labels("Handbook"), icon: Icon }],
  },
];

const item = (fields: Partial<AgendaItem> & Pick<AgendaItem, "id" | "source" | "title">): AgendaItem => ({
  kind: "task",
  action: null,
  count: null,
  ref: null,
  context: null,
  due: null,
  at: null,
  url: `/somewhere/${fields.id}`,
  note: null,
  ...fields,
});

const part = (fields: Partial<AgendaPart> & Pick<AgendaPart, "source">): AgendaPart => ({
  state: "ok",
  today,
  items: [],
  rest: 0,
  ...fields,
});

/** Answers each API path with its reply; anything else fails the test. */
function stubApi(replies: Record<string, { status?: number; body: unknown }>) {
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url, "http://localhost").pathname.replace("/api/v1", "");
    const reply = path === "/me" ? { body: me } : replies[path];
    if (!reply) throw new Error(`Unexpected request: ${url}`);
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function renderCard(
  ui: ReactNode = <NeedsYouCard />,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <ModulesContext.Provider value={modules}>
          <Suspense fallback={null}>{ui}</Suspense>
        </ModulesContext.Provider>
      ),
    }),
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

describe("NeedsYouCard", () => {
  it("lists every source's items in one list: overdue first, then today, then what waits", async () => {
    const fetch = stubApi({
      "/agenda/logbook": {
        body: part({
          source: "logbook",
          items: [item({ id: "s1", source: "logbook", kind: "step", title: "Four-day week", ref: "LB-4" })],
        }),
      },
      "/agenda/projects": {
        body: part({
          source: "projects",
          rest: 3,
          items: [
            item({ id: "t1", source: "projects", title: "Book movers", due: today, context: "New office" }),
            item({ id: "t2", source: "projects", title: "Order desks", due: plusDays(today, -2) }),
          ],
        }),
      },
      "/agenda/notion": { body: part({ source: "notion", state: "not_connected" }) },
    });
    renderCard();

    const list = await screen.findByRole("list");
    expect(await within(list).findByText("Feedback requested: Four-day week")).toBeInTheDocument();
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual([
      "Order desks",
      "Book movers",
      "Feedback requested: Four-day week",
    ]);
    expect(within(rows[0]!).getByText("2 days overdue")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Today")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Projects · New office")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Logbook · LB-4")).toBeInTheDocument();
    expect(screen.getByText("Notion is not_connected")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "3 more open tasks on My tasks" })).toHaveAttribute(
      "href",
      "/tasks",
    );
    // Today only, and never the Handbook (its module is off).
    const asked = fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/agenda/"));
    expect(asked.sort()).toEqual([
      "/api/v1/agenda/logbook?days=0",
      "/api/v1/agenda/notion?days=0",
      "/api/v1/agenda/projects?days=0",
    ]);
  });

  it("says when nothing waits, and which source could not be read", async () => {
    stubApi({
      "/agenda/logbook": { body: part({ source: "logbook" }) },
      "/agenda/projects": {
        status: 502,
        body: { error: { code: "provider_unavailable", message: "Not answering" } },
      },
      "/agenda/notion": { body: part({ source: "notion" }) },
    });
    renderCard();
    // The source is asked once more first.
    expect(await screen.findByText("Projects could not be read.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("Nothing waits for you today")).not.toBeInTheDocument();
  });

  it("reads the Hub's sources on every visit, the person's accounts at most every two minutes", async () => {
    const fetch = stubApi({
      "/agenda/logbook": { body: part({ source: "logbook" }) },
      "/agenda/projects": { body: part({ source: "projects" }) },
      "/agenda/notion": { body: part({ source: "notion" }) },
    });
    const asked = (source: string) =>
      fetch.mock.calls.filter(([url]) => String(url).includes(`/agenda/${source}?`)).length;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = renderCard(<NeedsYouCard />, client);
    expect(await screen.findByText("Nothing waits for you today")).toBeInTheDocument();
    first.unmount();

    // Back on the overview, e.g. after finishing a task.
    renderCard(<NeedsYouCard />, client);
    await waitFor(() => expect(asked("projects")).toBe(2));
    expect(asked("logbook")).toBe(2);
    expect(asked("notion")).toBe(1);
  });

  it("says when nothing waits for the person today", async () => {
    stubApi({
      "/agenda/logbook": { body: part({ source: "logbook" }) },
      "/agenda/projects": { body: part({ source: "projects" }) },
      "/agenda/notion": { body: part({ source: "notion" }) },
    });
    renderCard();
    expect(await screen.findByText("Nothing waits for you today")).toBeInTheDocument();
  });
});
