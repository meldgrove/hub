import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingLog, MeetingsOverview, Suggestions } from "@hub/shared/api/meetings";
import type { Me } from "@hub/shared/api/users";
import { meQuery } from "@/hooks/use-me";
import { later, leaveBy, openApp, returnToTab, startServer } from "@/test-app";
import { LogPage } from "./log-page";
import { MeetingsCard } from "./meetings-card";
import { MeetingsPage } from "./meetings-page";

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
  modules: ["logbook", "meetings"],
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
  tasks: [],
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

const weekly = {
  eventId: "kim-weekly-10",
  seriesId: "kim-weekly",
  title: "Weekly sync",
  start: "2026-12-10T13:00:00Z",
  end: "2026-12-10T13:30:00Z",
  others: 2,
  logId: null,
  draft: false,
};

describe("recurring meetings", () => {
  it("groups dates under one personal switch and lets me log a date with reminders off", async () => {
    const series = { id: weekly.seriesId, eventId: weekly.eventId, title: weekly.title, enabled: false };
    const items = [
      weekly,
      { ...weekly, eventId: "kim-weekly-03", start: "2026-12-03T13:00:00Z", end: "2026-12-03T13:30:00Z" },
    ];
    const calls = fakeApi({
      "GET /api/v1/meetings/unlogged": { state: "ok", items, series: [series] },
      "GET /api/v1/meetings/logs": { items: [], more: false },
      "POST /api/v1/meetings/logs/from-calendar": { id: LOG },
    });
    renderWithRouter(<MeetingsPage />);
    const expand = await screen.findByRole("button", { name: "Recurring meetings" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(expand);
    const toggle = screen.getByRole("switch", { name: /Remind me after each meeting.*Weekly sync/ });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Don't log" })).not.toBeInTheDocument();
    const dates = within(screen.getByRole("list", { name: weekly.title })).getAllByRole("button", {
      name: "Log",
    });
    expect(dates).toHaveLength(2);
    await userEvent.click(toggle);
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/api/v1/meetings/reminders",
      body: { eventId: weekly.eventId, enabled: true },
    });
    await userEvent.click(dates[1]!);
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/v1/meetings/logs/from-calendar",
      body: { eventId: "kim-weekly-03" },
    });
  });

  it("offers a personal dismissal on the overview", async () => {
    const calls = fakeApi({ "GET /api/v1/meetings/overview": { state: "ok", toLog: [weekly], today: [] } });
    renderWithRouter(<MeetingsCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss for me" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/v1/meetings/skips",
      body: { eventId: weekly.eventId },
    });
  });
});

describe("the overview's card", () => {
  it("asks about meetings that ended, and Don't log closes one, also after someone opened its log", async () => {
    const overview: MeetingsOverview = {
      state: "ok",
      toLog: [
        {
          eventId: "kim-budget",
          seriesId: null,
          title: "Budget review",
          start: "2026-12-10T09:00:00Z",
          end: "2026-12-10T10:00:00Z",
          others: 2,
          // Someone opened its log; an AI app's draft waits, nothing is written.
          logId: LOG,
          draft: true,
        },
      ],
      today: [],
    };
    const calls = fakeApi({ "GET /api/v1/meetings/overview": overview });
    renderWithRouter(<MeetingsCard />);
    const card = await screen.findByRole("region", { name: "What came out of it?" });
    expect(await within(card).findByText("Budget review")).toBeInTheDocument();
    expect(within(card).getByText(/with 2 others/)).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Open log" })).toBeInTheDocument();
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
  it("shows every member the notes and decisions, and writing only to the meeting's people", async () => {
    fakeApi({ [`GET /api/v1/meetings/logs/${LOG}`]: log() });
    renderWithRouter(<LogPage id={LOG} />);
    expect(await screen.findByRole("heading", { name: "Budget review", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("We go with the smaller venue.")).toBeInTheDocument();
    expect(screen.getByText("Only the meeting's people write in this log.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save notes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add task" })).not.toBeInTheDocument();
    expect(screen.getByText(/external/)).toBeInTheDocument();

    expect(screen.queryByRole("list", { name: "Tasks" })).not.toBeInTheDocument();

    // A decision goes to the Logbook's form, filled in, with a link back.
    const toLogbook = screen.getByRole("link", { name: "Add to Logbook" });
    const href = new URL(toLogbook.getAttribute("href")!, "http://localhost");
    expect(href.pathname).toBe("/logbook/new");
    expect(href.searchParams.get("type")).toBe("decision");
    expect(href.searchParams.get("decision")).toBe("We take the smaller venue.");
    expect(href.searchParams.get("link")).toBe(`${window.location.origin}/meetings/${LOG}`);
  });

  it("adds an AI app's draft only while the notes have no unsaved changes", async () => {
    const draft = {
      id: "2b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      app: "Claude",
      author: { id: KIM, name: "Kim" },
      text: "Anna sends the quote.",
      createdAt: "2026-12-10T10:10:00.000Z",
    };
    fakeApi({ [`GET /api/v1/meetings/logs/${LOG}`]: log({ canEdit: true, drafts: [draft] }) });
    renderWithRouter(<LogPage id={LOG} />);
    const add = await screen.findByRole("button", { name: "Add to the notes" });
    expect(add).toBeEnabled();
    await userEvent.type(screen.getByLabelText("Notes"), " Venue booked.");
    expect(add).toBeDisabled();
    expect(screen.getByText("Save your notes first, then add a draft.")).toBeInTheDocument();
  });

  it("adds a suggestion of the AI model only when the person confirms it", async () => {
    const suggestions: Suggestions = {
      decisions: ["Anna sends the quote by Friday."],
      tasks: [],
    };
    const calls = fakeApi({
      [`GET /api/v1/meetings/logs/${LOG}`]: log({ canEdit: true, canSuggest: true }),
      "GET /api/v1/people": { items: [], teams: [] },
      [`POST /api/v1/meetings/logs/${LOG}/suggestions`]: suggestions,
      [`POST /api/v1/meetings/logs/${LOG}/decisions`]: { id: LOG },
    });
    renderWithRouter(<LogPage id={LOG} />);
    await userEvent.click(await screen.findByRole("button", { name: "Suggest" }));
    const decision = (await screen.findByText("Anna sends the quote by Friday.")).closest("li")!;
    expect(calls.filter((call) => call.path.endsWith("/decisions"))).toEqual([]);
    await userEvent.click(within(decision).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        path: `/api/v1/meetings/logs/${LOG}/decisions`,
        body: { text: "Anna sends the quote by Friday." },
      }),
    );
    expect(screen.queryByRole("button", { name: "Add task" })).not.toBeInTheDocument();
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

    const historyPath = `/api/v1/meetings/logs/${LOG}/history`;
    const reads = fakeApi({
      [`GET /api/v1/meetings/logs/${LOG}`]: log({
        transcript: "Kim: The smaller venue is enough.",
        transcriptUpdatedAt: "2026-12-10T10:07:00.000Z",
      }),
      [`GET ${historyPath}`]: [
        {
          at: "2026-12-10T10:07:00.000Z",
          actor: { id: KIM, name: "Kim" },
          app: null,
          action: "transcript.changed",
          before: null,
          after: "Kim: The smaller venue is enough.",
        },
      ],
    });
    renderWithRouter(<LogPage id={LOG} />);
    await userEvent.click(await screen.findByRole("button", { name: "Show the transcript" }));
    expect(screen.getByText("Kim: The smaller venue is enough.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Transcript" })).not.toBeInTheDocument();
    expect(reads.some((call) => call.path === historyPath)).toBe(false);
    // The history names the change without repeating the transcript.
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    expect(
      within(await screen.findByRole("list", { name: "History" })).getByText(/changed the transcript/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/The smaller venue is enough/)).toHaveLength(1);
  });

  it("keeps unsaved notes, a transcript and a decision when reading the log again fails", async () => {
    const server = startServer({ [`GET /meetings/logs/${LOG}`]: () => ({ body: log({ canEdit: true }) }) });
    const { client } = openApp(`/meetings/${LOG}`);
    const fields = ["Notes", "Transcript", "Decision"].map((name) => ({ name, value: `My ${name}` }));
    await screen.findByRole("textbox", { name: "Notes" });
    for (const { name, value } of fields)
      fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });

    later(16_000);
    server.failing = 502;
    await returnToTab(client);
    expect(client.getQueryState(["meetings", "log", LOG])?.status).toBe("error");
    for (const { name, value } of fields) expect(screen.getByRole("textbox", { name })).toHaveValue(value);
  });

  it.each(["Notes", "Transcript", "Decision"])("asks before leaving with unsaved text: %s", async (name) => {
    startServer({ [`GET /meetings/logs/${LOG}`]: () => ({ body: log({ canEdit: true }) }) });
    const { router } = openApp(`/meetings/${LOG}`);
    fireEvent.change(await screen.findByRole("textbox", { name }), { target: { value: "My text" } });
    // The usual next step while writing notes: taking a decision over.
    const toLogbook = screen.getByRole("link", { name: "Add to Logbook" });
    await leaveBy(toLogbook, "Cancel");
    expect(screen.getByRole("textbox", { name })).toHaveValue("My text");
    await leaveBy(toLogbook, "Leave");
    await waitFor(() => expect(router.state.location.pathname).toBe("/logbook/new"));
  });

  it("does not ask once the text is saved", async () => {
    startServer({
      [`GET /meetings/logs/${LOG}`]: () => ({ body: log({ canEdit: true }) }),
      [`PUT /meetings/logs/${LOG}`]: () => ({ body: { changed: true } }),
      [`PUT /meetings/logs/${LOG}/transcript`]: () => ({ body: { changed: true } }),
      [`POST /meetings/logs/${LOG}/decisions`]: () => ({ body: {} }),
    });
    const { router } = openApp(`/meetings/${LOG}`);
    const buttons = { Notes: "Save notes", Transcript: "Save transcript", Decision: "Add decision" };
    for (const [name, button] of Object.entries(buttons)) {
      fireEvent.change(await screen.findByRole("textbox", { name }), { target: { value: "My text" } });
      await userEvent.click(screen.getByRole("button", { name: button }));
    }
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Decision" })).toHaveValue(""));
    fireEvent.click(screen.getByRole("link", { name: "Add to Logbook" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/logbook/new"));
  });

  it("takes no text while a decision is being added", async () => {
    let answer = (_: { status: number }) => {};
    startServer({
      [`GET /meetings/logs/${LOG}`]: () => ({ body: log({ canEdit: true }) }),
      [`POST /meetings/logs/${LOG}/decisions`]: () =>
        new Promise<{ status: number }>((resolve) => (answer = resolve)),
    });
    openApp(`/meetings/${LOG}`);
    const decision = await screen.findByRole("textbox", { name: "Decision" });
    fireEvent.change(decision, { target: { value: "Book the venue" } });
    fireEvent.click(screen.getByRole("button", { name: "Add decision" }));
    expect(decision).toHaveAttribute("readonly");
    answer({ status: 502 });
    await waitFor(() => expect(decision).not.toHaveAttribute("readonly"));
    expect(decision).toHaveValue("Book the venue");
  });

  it("does not ask about the notes of a log that was just deleted", async () => {
    startServer({
      [`GET /meetings/logs/${LOG}`]: () => ({ body: log({ canEdit: true, canDelete: true }) }),
      [`DELETE /meetings/logs/${LOG}`]: () => ({ status: 204 }),
    });
    const { router } = openApp(`/meetings/${LOG}`);
    const notes = await screen.findByRole("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "My text" } });
    await userEvent.click(screen.getByRole("button", { name: "Delete log" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete log" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/meetings"));
  });
});
