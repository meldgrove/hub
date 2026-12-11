import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingLog, MeetingsOverview, Suggestions } from "@hub/shared/api/meetings";
import type { Me } from "@hub/shared/api/users";
import { meQuery } from "@/hooks/use-me";
import { LogPage } from "./log-page";
import { MeetingsCard } from "./meetings-card";

const KIM = "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10";
const LEA = "8d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a11";
const LOG = "4b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";

const me: Me = {
  id: KIM,
  email: "kim@example.org",
  name: "Kim",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "UTC",
  teams: [],
  modules: ["projects", "logbook", "meetings"],
};

function renderWithRouter(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(meQuery.queryKey, me);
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

type Call = { method: string; path: string; body: unknown };

/** Answers by method and path; records every call. */
function fakeApi(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = new URL(url, "http://localhost").pathname;
      calls.push({ method, path, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      const key = `${method} ${path}`;
      if (!(key in routes)) return new Response(null, { status: 204 });
      return new Response(JSON.stringify(routes[key]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

beforeEach(() => vi.spyOn(window, "scrollTo").mockImplementation(() => undefined));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const log = (overrides: Partial<MeetingLog> = {}): MeetingLog => ({
  id: LOG,
  title: "Budget review",
  startsAt: "2026-12-10T09:00:00.000Z",
  endsAt: "2026-12-10T10:00:00.000Z",
  notes: "We go with the smaller venue.",
  transcript: "",
  transcriptUpdatedAt: null,
  fromCalendar: true,
  attendees: [
    { name: "Kim", email: "kim@example.org", personId: KIM, internal: true },
    { name: "Lea", email: "lea@example.org", personId: LEA, internal: true },
    { name: "Anna Partner", email: "anna@partner.example.net", personId: null, internal: false },
  ],
  decisions: [{ id: "1b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", text: "We take the smaller venue." }],
  tasks: [
    {
      id: "2b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      title: "Book the venue",
      assignee: { id: LEA, name: "Lea" },
      dueDate: "2026-12-15",
      taskNumber: null,
      done: false,
    },
  ],
  drafts: [],
  writtenBy: { id: LEA, name: "Lea" },
  createdAt: "2026-12-10T10:05:00.000Z",
  updatedAt: "2026-12-10T10:06:00.000Z",
  canEdit: false,
  canDelete: false,
  canSuggest: false,
  previous: null,
  history: [],
  ...overrides,
});

describe("the overview's card", () => {
  it("asks about meetings that ended, and Don't log closes one, also after someone opened its log", async () => {
    const overview: MeetingsOverview = {
      state: "ok",
      toLog: [
        {
          eventId: "kim-budget",
          title: "Budget review",
          start: "2026-12-10T09:00:00Z",
          end: "2026-12-10T10:00:00Z",
          others: 2,
          // Someone opened its log; an AI app's draft waits, nothing is written.
          logId: LOG,
          draft: true,
        },
      ],
      today: [
        {
          eventId: "kim-weekly",
          title: "Weekly sync",
          start: "2026-12-10T13:00:00Z",
          previous: { id: LOG, startsAt: "2026-12-03T13:00:00.000Z" },
          openTasks: 2,
        },
      ],
    };
    const calls = fakeApi({ "GET /api/v1/meetings/overview": overview });
    renderWithRouter(<MeetingsCard />);
    const card = await screen.findByRole("region", { name: "What came out of it?" });
    expect(await within(card).findByText("Budget review")).toBeInTheDocument();
    expect(within(card).getByText(/with 2 others/)).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Open log" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /2 open tasks from last time/ })).toHaveAttribute(
      "href",
      `/meetings/${LOG}`,
    );
    await userEvent.click(within(card).getByRole("button", { name: "Don't log" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        path: "/api/v1/meetings/skips",
        body: { eventId: "kim-budget" },
      }),
    );
  });
});

describe("a meeting log", () => {
  it("shows every member the notes, decisions and tasks, and writing only to the meeting's people", async () => {
    fakeApi({ [`GET /api/v1/meetings/logs/${LOG}`]: log() });
    renderWithRouter(<LogPage id={LOG} />);
    expect(await screen.findByRole("heading", { name: "Budget review", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("We go with the smaller venue.")).toBeInTheDocument();
    expect(screen.getByText("Only the meeting's people write in this log.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save notes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add task" })).not.toBeInTheDocument();
    expect(screen.getByText(/external/)).toBeInTheDocument();

    const tasks = screen.getByRole("list", { name: "Tasks" });
    expect(within(tasks).getByText("Book the venue")).toBeInTheDocument();
    expect(within(tasks).getByText(/Lea · due 15 Dec 2026/)).toBeInTheDocument();
    expect(within(tasks).getByText("Open")).toBeInTheDocument();

    // A decision goes to the Logbook's form, filled in, with a link back.
    const toLogbook = screen.getByRole("link", { name: "Add to Logbook" });
    const href = new URL(toLogbook.getAttribute("href")!, "http://localhost");
    expect(href.pathname).toBe("/logbook/new");
    expect(href.searchParams.get("type")).toBe("decision");
    expect(href.searchParams.get("decision")).toBe("We take the smaller venue.");
    expect(href.searchParams.get("link")).toBe(`${window.location.origin}/meetings/${LOG}`);
  });

  it("adds a suggestion of the AI model only when the person confirms it", async () => {
    const suggestions: Suggestions = {
      decisions: ["Anna sends the quote by Friday."],
      tasks: [{ title: "Send the invitation", assigneeId: LEA, dueDate: "2026-12-18" }],
    };
    const calls = fakeApi({
      [`GET /api/v1/meetings/logs/${LOG}`]: log({ canEdit: true, canSuggest: true }),
      "GET /api/v1/people": { items: [], teams: [] },
      [`POST /api/v1/meetings/logs/${LOG}/suggestions`]: suggestions,
      [`POST /api/v1/meetings/logs/${LOG}/tasks`]: {
        id: "3b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
        taskNumber: 4,
      },
    });
    renderWithRouter(<LogPage id={LOG} />);
    await userEvent.click(await screen.findByRole("button", { name: "Suggest" }));
    const task = (await screen.findByText("Send the invitation")).closest("li")!;
    expect(within(task).getByText(/Lea · 2026-12-18/)).toBeInTheDocument();
    expect(calls.filter((call) => call.method === "POST" && call.path.endsWith("/tasks"))).toEqual([]);

    await userEvent.click(within(task).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        path: `/api/v1/meetings/logs/${LOG}/tasks`,
        body: { title: "Send the invitation", assigneeId: LEA, dueDate: "2026-12-18" },
      }),
    );
    await waitFor(() => expect(screen.queryByText("Send the invitation")).not.toBeInTheDocument());
    // The decision waits for its own confirmation.
    expect(screen.getByText("Anna sends the quote by Friday.")).toBeInTheDocument();
    expect(calls.filter((call) => call.path.endsWith("/decisions"))).toEqual([]);
  });

  it("takes a pasted transcript from the meeting's people and shows it to readers on request", async () => {
    const calls = fakeApi({
      [`GET /api/v1/meetings/logs/${LOG}`]: log({ canEdit: true }),
      "GET /api/v1/people": { items: [], teams: [] },
      [`PUT /api/v1/meetings/logs/${LOG}/transcript`]: { changed: true },
    });
    // The save waits until the test lets it through.
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") await gate;
      return answer(url, init);
    });
    const view = renderWithRouter(<LogPage id={LOG} />);
    const field = await screen.findByRole("textbox", { name: "Transcript" });
    await userEvent.click(field);
    await userEvent.paste("Kim: The smaller venue is enough.");
    await userEvent.click(screen.getByRole("button", { name: "Save transcript" }));
    // Nothing can be typed while it saves.
    await waitFor(() => expect(field).toHaveAttribute("readonly"));
    release();
    await waitFor(() => expect(field).not.toHaveAttribute("readonly"));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "PUT",
        path: `/api/v1/meetings/logs/${LOG}/transcript`,
        body: { transcript: "Kim: The smaller venue is enough.", updatedAt: null },
      }),
    );
    view.unmount();
    vi.unstubAllGlobals();

    fakeApi({
      [`GET /api/v1/meetings/logs/${LOG}`]: log({
        transcript: "Kim: The smaller venue is enough.",
        transcriptUpdatedAt: "2026-12-10T10:07:00.000Z",
        history: [
          {
            at: "2026-12-10T10:07:00.000Z",
            actor: { id: KIM, name: "Kim" },
            app: null,
            action: "transcript.changed",
            before: null,
            after: "Kim: The smaller venue is enough.",
          },
        ],
      }),
    });
    renderWithRouter(<LogPage id={LOG} />);
    await userEvent.click(await screen.findByRole("button", { name: "Show the transcript" }));
    expect(screen.getByText("Kim: The smaller venue is enough.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Transcript" })).not.toBeInTheDocument();
    // The history names the change without repeating the transcript.
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    expect(
      within(screen.getByRole("list", { name: "History" })).getByText(/changed the transcript/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/The smaller venue is enough/)).toHaveLength(1);
  });
});
