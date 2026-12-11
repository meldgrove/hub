import { Suspense, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plusDays, type AgendaItem, type AgendaPart } from "@hub/shared/api/agenda";
import type { Me } from "@hub/shared/api/users";
import { ModulesContext, type WebModule } from "@/app/modules";
import { createFormatter } from "@/lib/format";
import { ComingUpCard } from "./coming-up";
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
      { source: "calendar", name: labels("Calendar"), icon: Icon, staleTime: 2 * 60_000 },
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
  waitingFor: null,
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

/** Answers each API path with its reply (sources not named: nothing); anything else fails the test. */
function stubApi(replies: Record<string, { status?: number; body: unknown }>) {
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url, "http://localhost").pathname.replace("/api/v1", "");
    const source = path.startsWith("/agenda/") ? path.slice("/agenda/".length) : null;
    const empty = source ? { body: part({ source: source as AgendaPart["source"] }) } : undefined;
    const reply: { status?: number; body: unknown } | undefined =
      path === "/me" ? { body: me } : (replies[path] ?? empty);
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
            // Coming up: due later, and what others owe the person.
            item({ id: "t3", source: "projects", title: "Plan the party", due: plusDays(today, 2) }),
            item({
              id: "t4",
              source: "projects",
              kind: "waiting",
              title: "Update the cost plan",
              due: plusDays(today, -1),
              waitingFor: "Sam",
            }),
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
    // Today and the next 7 days, read once for both cards; never the Handbook (its module is off).
    const asked = fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/agenda/"));
    expect(asked.sort()).toEqual([
      "/api/v1/agenda/calendar?days=7",
      "/api/v1/agenda/logbook?days=7",
      "/api/v1/agenda/notion?days=7",
      "/api/v1/agenda/projects?days=7",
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

describe("ComingUpCard", () => {
  it("groups the next days' items by day: what others owe the person and is overdue first", async () => {
    stubApi({
      "/agenda/logbook": {
        body: part({
          source: "logbook",
          items: [
            item({
              id: "s1",
              source: "logbook",
              kind: "step",
              title: "Remote work",
              due: plusDays(today, 5),
            }),
          ],
        }),
      },
      "/agenda/projects": {
        body: part({
          source: "projects",
          items: [
            // Today's own task is in "Needs you today".
            item({ id: "t1", source: "projects", title: "Book movers", due: today }),
            item({ id: "t2", source: "projects", title: "Plan the party", due: plusDays(today, 2) }),
            item({
              id: "t3",
              source: "projects",
              kind: "waiting",
              title: "Update the cost plan",
              due: plusDays(today, -1),
              waitingFor: "Sam",
            }),
            item({
              id: "t4",
              source: "projects",
              kind: "waiting",
              title: "Send the slides",
              due: today,
              waitingFor: "Sam",
            }),
          ],
        }),
      },
      "/agenda/calendar": {
        body: part({
          source: "calendar",
          items: [
            item({
              id: "e1",
              source: "calendar",
              kind: "meeting",
              action: "answer",
              title: "Team retro",
              due: plusDays(today, 2),
              at: `${plusDays(today, 2)}T10:00:00Z`,
            }),
            item({
              id: "e2",
              source: "calendar",
              kind: "meeting",
              count: 2,
              title: "Budget review",
              due: plusDays(today, 5),
              at: `${plusDays(today, 5)}T09:00:00Z`,
            }),
          ],
        }),
      },
    });
    renderCard(<ComingUpCard />);

    const format = createFormatter("en");
    // Each source loads on its own: wait for all of them.
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(4));
    const groups = screen.getAllByRole("region");
    expect(groups.map((group) => within(group).getByRole("heading").textContent)).toEqual([
      "Overdue",
      "Today",
      format.dateDay(plusDays(today, 2)),
      format.dateDay(plusDays(today, 5)),
    ]);
    const rows = (index: number) =>
      within(groups[index]!)
        .getAllByRole("listitem")
        .map((row) => row.textContent);
    expect(rows(0)).toEqual([expect.stringMatching(/Update the cost plan.*Waiting for Sam.*1 day overdue/)]);
    expect(rows(1)).toEqual([expect.stringMatching(/Send the slides.*Waiting for Sam.*Today/)]);
    expect(rows(2)).toEqual([
      expect.stringMatching(/Team retro.*Not answered/),
      expect.stringContaining("Plan the party"),
    ]);
    expect(rows(3)).toEqual([
      expect.stringMatching(/^Budget review.*2 open tasks between you$/),
      expect.stringContaining("Feedback requested: Remote work"),
    ]);
    expect(screen.queryByText("Book movers")).not.toBeInTheDocument();
  });

  it("says when nothing is coming up", async () => {
    stubApi({});
    renderCard(<ComingUpCard />);
    expect(await screen.findByText("Nothing in the next 7 days")).toBeInTheDocument();
  });
});
