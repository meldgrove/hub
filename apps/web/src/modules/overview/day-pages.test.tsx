import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BriefState } from "@hub/shared/api/brief";
import type { Me } from "@hub/shared/api/users";
import { ThemeProvider } from "@/lib/theme";
import { createAppRouter } from "@/router";
import { routeFetch } from "@/test-utils";
import { refreshAgenda } from "./agenda-api";

const today = "2026-12-14";
const meeting = (time: string) => ({
  id: time,
  title: "Planning",
  start: today + "T" + time + ":00Z",
  end: today + "T16:00:00Z",
  allDay: false,
  withOthers: false,
  attendees: 1,
});
const later = { ...meeting("16:00"), title: "Wrap-up", end: today + "T16:30:00Z" };
const tasks = [
  { title: "Order chairs", due: "2026-12-13" },
  { title: "Book a room", due: today },
  { title: "Tomorrow in Berlin", due: "2026-12-14T23:30:00Z" },
  { title: "Undated idea", due: null },
].map((task) => ({ ...task, id: task.title, url: "https://example.org", source: "Office" }));

function openHub(
  path: "/" | "/tasks",
  modules: Me["modules"] = ["connections", "logbook"],
  id = "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10",
) {
  const me: Me = {
    id,
    email: "kim@example.org",
    name: "Kim Example",
    role: "member",
    image: null,
    locale: "en",
    timeZone: "Europe/Berlin",
    teams: [],
    modules,
  };
  const empty = { today, state: "ok", items: [], rest: 0 };
  const mail = [
    {
      id: "letter",
      kind: "email",
      source: "gmail",
      title: "Invitation",
      at: today + "T11:00:00Z",
      due: null,
      url: "https://example.org",
    },
  ];
  const steps: object[] = [];
  const dismiss = { status: 204 };
  const inbox = { revision: "initial" };
  const brief: BriefState = {
    state: "ready",
    scheduledAt: null,
    brief: {
      date: today,
      createdAt: today + "T11:05:00Z",
      summary: "Plan the review and confirm the invitation.",
      points: [
        { kind: "meeting", text: "Prepare for the review.", url: null, endsAt: today + "T12:00:00Z" },
        { kind: "email", text: "Confirm the invitation.", url: mail[0]!.url, receivedAt: mail[0]!.at },
      ],
      unread: [],
    },
  };
  const fetch = routeFetch({
    "GET /api/v1/me": { body: me },
    "GET /api/v1/auth-config": { body: { appName: "Hub" } },
    "GET /api/v1/switcher": { body: { applications: [] } },
    "GET /api/v1/connections": { body: { crm: null } },
    "GET /api/v1/brief": { body: brief },
    "GET /api/v1/overview/meetings": { body: { state: "ok", items: [meeting("15:00"), later] } },
    "GET /api/v1/overview/tasks": { body: { state: "ok", sources: 1, items: tasks } },
    "GET /api/v1/logbook/tasks": {
      body: {
        items: [
          { key: "1", number: 1, title: "Team budget", kind: "feedback", count: null, due: today },
          { key: "2", number: 2, title: "New office", kind: "feedback", count: null, due: null },
        ],
      },
    },
    "GET /api/v1/agenda/notion": {
      body: {
        ...empty,
        source: "notion",
        rest: 1,
        items: tasks.slice(0, 3).map((task, index) => ({
          ...task,
          kind: "task",
          source: "notion",
          due: index === 2 ? "2026-12-15" : task.due,
        })),
      },
    },
    "GET /api/v1/agenda/gmail": {
      body: { ...empty, source: "gmail", items: mail, revision: inbox.revision },
    },
    "GET /api/v1/overview/emails/revision": { body: inbox },
    "POST /api/v1/overview/emails/dismiss": dismiss,
    "GET /api/v1/agenda/calendar": { body: { ...empty, source: "calendar" } },
    "GET /api/v1/agenda/logbook": { body: { ...empty, source: "logbook", items: steps } },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    queryClient: client,
  });
  const { unmount } = render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { fetch, client, router, mail, steps, dismiss, inbox, brief, unmount };
}

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(today + "T12:00:00Z"));
});
afterEach(() => {
  sessionStorage.clear();
  localStorage.removeItem("meldgrove.shortcuts");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const focus = () => screen.getByRole("textbox", { name: /One thing/ });

describe("Morning brief on Overview", () => {
  const card = () => screen.queryByRole("region", { name: "Your morning brief" });

  it("retires the meeting in both cards on an open page, including briefs with only a calendar link", async () => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
      now: new Date(today + "T11:59:30Z"),
      shouldAdvanceTime: true,
    });
    const { client, brief, fetch } = openHub("/", ["connections", "brief"]);
    const url = "https://calendar.example.org/review";
    brief.brief!.points[0] = { kind: "meeting", text: "Prepare for the review.", url };
    const current = { ...meeting("11:00"), url, title: "Budget review", end: today + "T12:00:00Z" };
    const allDay = {
      ...meeting("00:00"),
      allDay: true,
      title: "Conference",
      start: today,
      end: "2026-12-15",
    };
    client.setQueryData(["overview", "meetings"], { state: "ok", items: [allDay, current, later] });
    await screen.findByText("Budget review");
    await screen.findByText("Prepare for the review.");
    await screen.findByText("Plan the review and confirm the invitation.");
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.queryByText(/review/i)).toBeNull();
    expect(screen.getByText("Conference")).toBeInTheDocument();
    expect(screen.getByText("Wrap-up")).toBeInTheDocument();
    expect(screen.getByText("Confirm the invitation.")).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => url.endsWith("/overview/meetings"))).toHaveLength(0);
  });

  it("drops the finished meeting and stale summary, then clears the card on return from Gmail", async () => {
    const { mail, inbox, fetch } = openHub("/", ["connections", "brief"]);
    await screen.findByText("Invitation");
    expect(await screen.findByText("Confirm the invitation.")).toBeInTheDocument();
    expect(screen.queryByText(/review/i)).toBeNull();
    mail.length = 0;
    inbox.revision = "read";
    act(() => window.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(card()).toBeNull());
    expect(screen.queryByText("Invitation")).toBeNull();
    expect(screen.getByRole("button", { name: "Update morning brief" })).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => url.endsWith("/brief"))).toHaveLength(1);
    expect(fetch.mock.calls.filter(([url]) => url.includes("/agenda/gmail"))).toHaveLength(2);
  });

  it.each(["Your morning brief", "Needs you today"])(
    "dismisses the same message in both cards from %s",
    async (region) => {
      openHub("/", ["connections", "brief"]);
      await screen.findByText("Invitation");
      await screen.findByText("Confirm the invitation.");
      const section = within(screen.getByRole("region", { name: region }));
      fireEvent.click(await section.findByRole("button", { name: "Dismiss “Invitation”" }));
      await waitFor(() => expect(card()).toBeNull());
      expect(screen.queryByText("Invitation")).toBeNull();
      expect(screen.getByText("Order chairs")).toBeInTheDocument();
    },
  );

  it("keeps a new reply in the agenda without reviving the old instruction", async () => {
    const { client, mail } = openHub("/", ["connections", "brief"]);
    await screen.findByText("Confirm the invitation.");
    await screen.findByText("Invitation");
    client.setQueryData(["overview", "agenda", "gmail", 7], {
      today,
      source: "gmail",
      state: "ok",
      rest: 0,
      items: [{ ...mail[0], title: "Re: Invitation", at: today + "T11:50:00Z" }],
    });
    await screen.findByText("Re: Invitation");
    await waitFor(() => expect(card()).toBeNull());
  });

  it("rechecks an older, empty inbox when a new brief has a message", async () => {
    const { client, fetch } = openHub("/", ["connections", "brief"]);
    client.setQueryData(
      ["overview", "agenda", "gmail", 7],
      { today, source: "gmail", state: "ok", items: [], rest: 0 },
      { updatedAt: Date.now() - 60_000 },
    );
    // Only the brief changes, as when a scheduled brief finishes on an open page.
    await screen.findByRole("button", { name: "Update morning brief" });
    client.setQueryData<BriefState>(["overview", "brief"], (state) => ({
      ...state!,
      brief: { ...state!.brief!, createdAt: new Date().toISOString() },
    }));
    await screen.findByText("Invitation");
    expect(screen.getByText("Confirm the invitation.")).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => url.includes("/agenda/gmail"))).toHaveLength(1);
  });

  it("retains other points and warnings and never infers completion from a failed read", async () => {
    const { client, brief } = openHub("/", ["connections", "brief"]);
    brief.brief!.points.push({ kind: "decision", text: "See the new policy.", url: "/logbook/LB-7" });
    brief.brief!.unread.push("notion");
    await screen.findByText("See the new policy.");
    await screen.findByText("Invitation");
    const key = ["overview", "agenda", "gmail", 7];
    const empty = { today, source: "gmail", items: [], rest: 0 };
    client.setQueryData(key, { ...empty, state: "reconnect" });
    await waitFor(() => expect(screen.queryByText("Invitation")).toBeNull());
    expect(screen.getByText("Confirm the invitation.")).toBeInTheDocument();
    client.setQueryData(key, { ...empty, state: "ok" });
    await waitFor(() => expect(screen.queryByText("Confirm the invitation.")).toBeNull());
    expect(screen.getByText("See the new policy.")).toBeInTheDocument();
    expect(screen.getByText(/Could not read all the data from Notion/)).toBeInTheDocument();
  });

  it("drops tasks that no longer need the person today", async () => {
    const { client, brief, steps } = openHub("/", ["connections", "brief", "logbook"]);
    const url = "/logbook/LB-1";
    const step = { source: "logbook", kind: "step", title: "Team budget", due: null, url };
    steps.push({ ...step, id: "1:feedback", action: "feedback" });
    brief.brief!.points = [
      { kind: "task", text: "Comment on the budget.", url, item: { source: "logbook", id: "1:feedback" } },
      { kind: "task", text: "Order them.", url: null, item: { source: "notion", id: "Order chairs" } },
      {
        kind: "task",
        text: "Moved to later.",
        url: null,
        item: { source: "notion", id: "Tomorrow in Berlin" },
      },
      // Not readable here, and from a brief that did not keep the item.
      { kind: "task", text: "Check the suggestion.", url: null, item: { source: "handbook", id: "change" } },
      { kind: "task", text: "Written before.", url: "/logbook/LB-9" },
    ];
    await screen.findByText("Order chairs");
    expect(await screen.findByText("Comment on the budget.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Moved to later.")).toBeNull());
    expect(screen.queryByText(/Plan the review/)).toBeNull();

    // The person gave feedback; the same proposal now waits for another step.
    steps[0] = { ...step, id: "1:answer", action: "answer" };
    await act(() => refreshAgenda(client, "logbook"));
    await waitFor(() => expect(screen.queryByText("Comment on the budget.")).toBeNull());
    for (const text of ["Order them.", "Check the suggestion.", "Written before."])
      expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("reads an older list again before it drops a task of a new brief", async () => {
    const { client, fetch } = openHub("/", ["connections", "brief"]);
    client.setQueryData(
      ["overview", "agenda", "notion", 7],
      { today, source: "notion", state: "ok", items: [], rest: 0 },
      { updatedAt: Date.now() - 60_000 },
    );
    const text = "Order them.";
    const item = { source: "notion", id: "Order chairs" } as const;
    await screen.findByText("Confirm the invitation.");
    client.setQueryData<BriefState>(["overview", "brief"], (state) => ({
      ...state!,
      brief: {
        ...state!.brief!,
        createdAt: new Date().toISOString(),
        points: [{ kind: "task", text, url: null, item }],
      },
    }));
    await screen.findByText("Order chairs");
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => url.includes("/agenda/notion"))).toHaveLength(1);
  });
});

describe("Gmail on the overview", () => {
  it("dismisses a conversation separately from its link and leaves other work alone", async () => {
    const { fetch } = openHub("/");
    expect(await screen.findByRole("link", { name: "Invitation" })).toHaveAttribute(
      "href",
      "https://example.org",
    );
    await click("Dismiss “Invitation”");
    await waitFor(() => expect(screen.queryByText("Invitation")).toBeNull());
    expect(screen.getByText("Order chairs")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/overview/emails/dismiss",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ threadId: "letter", receivedAt: today + "T11:00:00Z" }),
      }),
    );
  });

  it("keeps the row and allows a retry if dismissal fails", async () => {
    const { dismiss } = openHub("/");
    dismiss.status = 500;
    await click("Dismiss “Invitation”");
    expect(await screen.findByText("Could not hide the conversation. Try again.")).toBeInTheDocument();
    expect(screen.getByText("Invitation")).toBeInTheDocument();
    dismiss.status = 204;
    await click("Dismiss “Invitation”");
    await waitFor(() => expect(screen.queryByText("Invitation")).toBeNull());
  });

  it("rechecks mail on return from Gmail even when the previous read was just seconds ago", async () => {
    const { mail, inbox } = openHub("/");
    await screen.findByText("Invitation");
    mail.length = 0;
    inbox.revision = "archived";
    act(() => window.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(screen.queryByText("Invitation")).toBeNull());
  });

  it("refreshes visible mail every 30 seconds and stops when the list is empty", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { fetch, mail, inbox } = openHub("/");
    await screen.findByText("Invitation");
    const reads = (suffix: string) => fetch.mock.calls.filter(([url]) => url.includes(suffix));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(reads("/overview/emails/revision")).toHaveLength(1);
    expect(reads("/agenda/gmail")).toHaveLength(1);
    mail.length = 0;
    inbox.revision = "archived";
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(screen.queryByText("Invitation")).toBeNull());
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(reads("/overview/emails/revision")).toHaveLength(2);
    expect(reads("/agenda/gmail")).toHaveLength(2);
    expect(reads("/agenda/notion")).toHaveLength(1);
  });
});

describe("Calm mode", () => {
  it("starts immediately even just before a meeting and stays on without a timer", async () => {
    const { client, unmount } = openHub("/tasks");
    client.setQueryData(["overview", "meetings"], { state: "ok", items: [meeting("12:04")] });
    await click("Calm mode");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Planning")).toBeInTheDocument();
    await click("Calm mode options");
    expect(screen.queryByText("25 min")).toBeNull();
    expect(screen.getByText(/within five minutes/)).toBeInTheDocument();
    unmount();
    vi.setSystemTime(new Date(today + "T14:00:00Z"));
    openHub("/tasks");
    await click("Show everything");
    expect(await screen.findByText("Undated idea")).toBeInTheDocument();
    await click("End calm mode");
    await click("Calm mode");
    expect(screen.queryByText("Undated idea")).toBeNull();
    expect(screen.getByText("Show everything")).toBeInTheDocument();
  });

  it("restores the original deadline, never the private line or another person's session", async () => {
    const first = openHub("/tasks", []);
    await click("Calm mode");
    await click("Calm mode options");
    fireEvent.change(focus(), { target: { value: "Private reminder" } });
    fireEvent.keyDown(focus(), { key: "c" });
    await click("25 min");
    expect(JSON.stringify(sessionStorage)).not.toContain("Private reminder");
    first.unmount();
    vi.setSystemTime(new Date(today + "T12:06:00Z"));
    const second = openHub("/", []);
    expect(await screen.findByText("Calm until 13:25")).toBeInTheDocument();
    await click("Calm mode options");
    expect(focus()).toHaveValue("");
    second.unmount();
    openHub("/tasks", [], "another-person");
    expect(await screen.findByRole("button", { name: "Calm mode" })).toBeInTheDocument();
    expect(sessionStorage.getItem("hub.calm")).toBeNull();
  });

  it("ignores an expired timer on reload and still works with storage blocked", async () => {
    const first = openHub("/tasks", []);
    await click("Calm mode");
    await click("Calm mode options");
    await click("25 min");
    first.unmount();
    vi.setSystemTime(new Date(today + "T12:26:00Z"));
    const second = openHub("/tasks", []);
    expect(await screen.findByRole("button", { name: "Calm mode" })).toBeInTheDocument();
    expect(sessionStorage.getItem("hub.calm")).toBeNull();
    second.unmount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    openHub("/tasks", []);
    await click("Calm mode");
    await click("End calm mode");
  });

  it("respects the single-letter preference and leaves the button available", async () => {
    localStorage.setItem("meldgrove.shortcuts", "off");
    openHub("/tasks", []);
    const button = await screen.findByRole("button", { name: "Calm mode" });
    fireEvent.keyDown(document, { key: "c" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
  });

  it("advances to the next meeting without ending an untimed session", async () => {
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
      now: new Date(today + "T14:59:30Z"),
      shouldAdvanceTime: true,
    });
    openHub("/tasks");
    await click("Calm mode");
    await screen.findByText("Planning");
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByText("Wrap-up")).toBeInTheDocument();
    expect(screen.queryByText("Planning")).toBeNull();
    await click("End calm mode");
  });

  it.each(["/", "/tasks"] as const)("updates due work after a night away on %s", async (path) => {
    openHub(path);
    await click("Calm mode");
    await screen.findByText("Book a room");
    expect(screen.queryByText("Tomorrow in Berlin")).toBeNull();
    act(() => {
      vi.setSystemTime(new Date(today + "T23:15:00Z"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByText("Tomorrow in Berlin")).toBeInTheDocument();
    if (path === "/") expect(screen.getByText(/Tuesday.*15 December/)).toBeInTheDocument();
  });

  it("can remove a timer without ending the view", async () => {
    openHub("/tasks", []);
    await screen.findByRole("button", { name: "Calm mode" });
    fireEvent.keyDown(document, { key: "c" });
    await click("Calm mode options");
    await click("25 min");
    await click("Calm mode options");
    await click("When I turn it off");
    act(() => {
      vi.setSystemTime(new Date(today + "T13:00:00Z"));
      window.dispatchEvent(new Event("pageshow"));
    });
    await click("End calm mode");
    expect(sessionStorage.getItem("hub.calm")).toBeNull();
  });

  it("shares the timer and private line across pages but reveals hidden work only on request", async () => {
    const { fetch, router } = openHub("/");
    expect(await screen.findByText("Invitation")).toBeInTheDocument();
    await click("Calm mode");
    await click("Calm mode options");
    fireEvent.change(focus(), { target: { value: "Write opening" } });
    await click("Until 15:55");
    expect(screen.getByText("Calm until 15:55")).toBeInTheDocument();
    expect(screen.getByText("Planning")).toBeInTheDocument();
    expect(screen.queryByText("Wrap-up")).not.toBeInTheDocument();
    expect(screen.queryByText("Invitation")).not.toBeInTheDocument();
    expect(screen.queryByText("Coming up")).not.toBeInTheDocument();
    expect(screen.getByText("Order chairs")).toBeInTheDocument();
    expect(screen.getByText("Book a room")).toBeInTheDocument();
    await act(() => router.navigate({ to: "/tasks" }));
    expect(await screen.findByText(/Team budget/)).toBeInTheDocument();
    expect(screen.getByText("Write opening")).toBeInTheDocument();
    expect(screen.getByText("Calm until 15:55")).toBeInTheDocument();
    expect(screen.getByText("Order chairs")).toBeInTheDocument();
    expect(screen.getByText("Book a room")).toBeInTheDocument();
    expect(screen.queryByText(/New office/)).not.toBeInTheDocument();
    expect(screen.queryByText("Undated idea")).not.toBeInTheDocument();
    expect(screen.queryByText("Tomorrow in Berlin")).not.toBeInTheDocument();
    await click("Show everything");
    expect(screen.getByText(/New office/)).toBeInTheDocument();
    expect(screen.getByText("Undated idea")).toBeInTheDocument();
    expect(screen.getByText("Tomorrow in Berlin")).toBeInTheDocument();
    await click("Calm mode options");
    fireEvent.change(focus(), { target: { value: "Rewrite opening" } });
    fireEvent.keyDown(focus(), { key: "Enter" });
    await act(() => router.navigate({ to: "/" }));
    expect(screen.getByText("Rewrite opening")).toBeInTheDocument();
    expect(screen.queryByText("Coming up")).not.toBeInTheDocument();
    await click("End calm mode");
    expect(screen.getByText("Coming up")).toBeInTheDocument();
    await click("Calm mode");
    await click("Calm mode options");
    expect(focus()).toHaveValue("");
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("opening");
  });

  it("shortens a session for an earlier meeting, never extends it and ends inside the buffer", async () => {
    const { client } = openHub("/tasks");
    await click("Calm mode");
    await click("Calm mode options");
    await click("Until 15:55");
    const replace = (time: string) =>
      client.setQueryData(["overview", "meetings"], { state: "ok", items: [meeting(time)] });
    replace("12:30");
    expect(await screen.findByText("Calm until 13:25")).toBeInTheDocument();
    replace("14:00");
    await waitFor(() => expect(screen.getByText("15:00–17:00")).toBeInTheDocument());
    expect(screen.getByText("Calm until 13:25")).toBeInTheDocument();
    replace("12:04");
    expect(await screen.findByRole("button", { name: "Calm mode" })).toBeInTheDocument();
    expect(screen.getByText("Undated idea")).toBeInTheDocument();
  });

  it("works without connected accounts and restores the page on waking after expiry", async () => {
    const { fetch } = openHub("/tasks", []);
    await click("Calm mode");
    await click("Calm mode options");
    await click("25 min");
    expect(screen.getByText("Calm until 13:25")).toBeInTheDocument();
    expect(screen.queryByText("No module with tasks is on")).not.toBeInTheDocument();
    act(() => {
      vi.setSystemTime(new Date(today + "T12:26:00Z"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByText("No module with tasks is on")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => url.includes("meetings"))).toBe(false);
  });

  it("keeps a failed calendar visible and still offers both fixed durations", async () => {
    const { client } = openHub("/tasks");
    client.setQueryData(["overview", "meetings"], { state: "reconnect", items: [] });
    await click("Calm mode");
    await click("Calm mode options");
    expect(screen.getAllByText(/Calendar unavailable/).length).toBeGreaterThan(0);
    expect(screen.getByText("25 min")).toBeInTheDocument();
    await click("60 min");
    expect(screen.getByText(/Calendar unavailable/)).toBeInTheDocument();
    expect(screen.getByText("Calm until 14:00")).toBeInTheDocument();
  });

  it("skips all-day and past events and only offers time that fits before the next meeting", async () => {
    const { client } = openHub("/tasks");
    client.setQueryData(["overview", "meetings"], {
      state: "ok",
      items: [
        { ...meeting("00:00"), allDay: true, start: today, end: "2026-12-15" },
        { ...meeting("09:00"), end: today + "T10:00:00Z" },
        meeting("12:20"),
      ],
    });
    await click("Calm mode");
    await click("Calm mode options");
    expect(screen.queryByText("25 min")).not.toBeInTheDocument();
    expect(screen.queryByText("60 min")).not.toBeInTheDocument();
    await click("Until 13:15");
    expect(screen.getByText("Calm until 13:15")).toBeInTheDocument();
    expect(screen.getAllByText("Planning")).toHaveLength(1);
  });

  it("keeps an empty day quiet and restores the normal sections when peeking", async () => {
    const { client } = openHub("/", ["connections"]);
    client.setQueryData(["overview", "meetings"], { state: "ok", items: [] });
    client.setQueryData(["overview", "agenda", "notion", 7], {
      source: "notion",
      state: "ok",
      items: [],
      rest: 0,
      today,
    });
    expect(await screen.findByText("No meetings today")).toBeInTheDocument();
    await click("Calm mode");
    await click("Calm mode options");
    await click("25 min");
    expect(screen.queryByText("No meetings today")).not.toBeInTheDocument();
    expect(screen.queryByText("Needs you today")).not.toBeInTheDocument();
    expect(screen.queryByText("Coming up")).not.toBeInTheDocument();
    await click("Show everything");
    expect(screen.getByText("No meetings today")).toBeInTheDocument();
    await click("Show less");
    expect(screen.getByText("Calm until 13:25")).toBeInTheDocument();
    expect(screen.queryByText("No meetings today")).not.toBeInTheDocument();
  });
});

describe("Overview calendar changes", () => {
  const calendar = ["overview", "meetings"];
  const notion = ["overview", "agenda", "notion", 7];
  const empty = { today, state: "ok", items: [], rest: 0 };
  const free = { state: "ok", completeDay: today, items: [] };
  const frame = () => screen.queryByRole("button", { name: "Frame it" });

  function clearDay(modules: Me["modules"] = ["connections"]) {
    const { client } = openHub("/", modules);
    client.setQueryData(calendar, free);
    client.setQueryData(notion, { ...empty, source: "notion" });
    client.setQueryData(["overview", "agenda", "gmail", 7], { ...empty, source: "gmail" });
    return client;
  }

  it("keeps the brief update button after dismissing the last email on a clear Monday", async () => {
    const { client } = openHub("/", ["connections", "brief"]);
    client.setQueryData(calendar, free);
    client.setQueryData(notion, { ...empty, source: "notion" });
    const brief = await screen.findByRole("region", { name: "Your morning brief" });
    fireEvent.click(await within(brief).findByRole("button", { name: "Dismiss “Invitation”" }));
    await screen.findByRole("button", { name: "Frame it" });
    expect(screen.getByRole("button", { name: "Update morning brief" })).toBeInTheDocument();
  });

  it("frames the local date on a clear Monday, keeps upcoming work and withdraws the print when due work arrives", async () => {
    const client = clearDay();
    await click("Frame it");
    expect(screen.getByText("Still life with calendar")).toBeInTheDocument();
    expect(screen.getByText("14 Dec 2026 · Ink on empty space")).toBeInTheDocument();
    expect(screen.queryByText("No meetings today")).not.toBeInTheDocument();
    expect(screen.queryByText("Needs you today")).not.toBeInTheDocument();
    expect(screen.queryByText("Coming up")).not.toBeInTheDocument();
    await click("Back to Monday");
    expect(screen.queryByText("Still life with calendar")).not.toBeInTheDocument();
    const update = (due: string) =>
      client.setQueryData(notion, {
        ...empty,
        source: "notion",
        items: [{ ...tasks[0], source: "notion", kind: "task", due }],
      });
    update("2026-12-15");
    expect(await screen.findByText("Coming up")).toBeInTheDocument();
    expect(frame()).toBeInTheDocument();
    update(today);
    await waitFor(() => expect(frame()).toBeNull());
    expect(screen.getByText("Order chairs")).toBeInTheDocument();
  });

  it("waits for Friday's meeting to be logged before offering the Monday print", async () => {
    const client = clearDay(["connections", "meetings"]);
    const friday = {
      eventId: "review",
      title: "Friday review",
      start: "2026-12-11T09:00:00Z",
      end: "2026-12-11T10:00:00Z",
      others: 2,
      logId: null,
      draft: false,
    };
    const logs = ["meetings", "overview"];
    client.setQueryData(logs, { state: "ok", today: [], toLog: [] });
    await screen.findByRole("button", { name: "Frame it" });
    client.setQueryData(logs, { state: "ok", today: [], toLog: [friday] });
    await screen.findByText("Friday review");
    expect(frame()).toBeNull();
    client.setQueryData(logs, { state: "ok", today: [], toLog: [] });
    await screen.findByRole("button", { name: "Frame it" });
  });

  it("suppresses the invitation for an incomplete calendar, failed source or private follow-up", async () => {
    const client = clearDay();
    await screen.findByRole("button", { name: "Frame it" });
    client.setQueryData(calendar, { state: "ok", items: [] });
    await waitFor(() => expect(frame()).toBeNull());
    client.setQueryData(notion, { ...empty, state: "reconnect", source: "notion" });
    client.setQueryData(calendar, free);
    await screen.findByText(/Connect Notion again/);
    expect(frame()).toBeNull();
    client.setQueryData(["connections"], {
      crm: { binding: "abc", origin: "https://crm.example.org", followUps: true },
    });
    client.setQueryData(["crm-follow-ups", "abc"], {
      today,
      items: [
        {
          revision: "r",
          entityType: "contact",
          entityId: "a",
          label: "Team",
          action: "Call back",
          dueDate: today,
        },
      ],
    });
    client.setQueryData(notion, { ...empty, source: "notion" });
    await screen.findByText("Call back");
    expect(frame()).toBeNull();
  });

  it("does not compare with cached bookings from an earlier visit", async () => {
    const { client } = openHub("/", ["connections"]);
    client.setQueryData(calendar, { ...free, items: [meeting("13:00")] });
    await screen.findByText("Planning");
    client.setQueryData(calendar, free);
    await screen.findByText("No meetings today");
    expect(screen.queryByText(/in one piece/)).toBeNull();
  });

  it("only compares complete reads from one visit, and removes a clearing if it fills up again", async () => {
    const { client } = openHub("/", ["connections"]);
    const review = { ...meeting("13:00"), title: "Review", end: today + "T14:00:00Z" };
    const next = meeting("15:00");
    const full = { ...free, items: [review, next] };
    const moved = { ...free, items: [next] };
    client.setQueryData(calendar, full);
    await screen.findByText("Review");
    expect(screen.queryByText(/in one piece/)).toBeNull();
    client.setQueryData(calendar, { state: "reconnect", items: [] });
    await screen.findByText(/Connect Google again/);
    client.setQueryData(calendar, moved);
    await screen.findByText("Planning");
    expect(screen.queryByText(/in one piece/)).toBeNull();
    client.setQueryData(calendar, full);
    await screen.findByText("Review");
    client.setQueryData(calendar, moved);
    expect(await screen.findByText("Three hours in one piece.")).toBeInTheDocument();
    expect(screen.getByText("Clear from 13:00 to 16:00")).toBeInTheDocument();
    await click("See before");
    expect(screen.getByText("Previously booked · 14:00–15:00")).toBeInTheDocument();
    expect(screen.queryByText("Review")).toBeNull();
    client.setQueryData(calendar, full);
    await screen.findByText("Review");
    expect(screen.queryByText(/in one piece/)).toBeNull();
  });
});
