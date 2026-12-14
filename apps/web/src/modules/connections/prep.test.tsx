import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgendaItem } from "@hub/shared/api/agenda";
import type { Meeting, MeetingList, MeetingPrep } from "@hub/shared/api/overview";
import { Meetings } from "./day";
import { MeetingDetails } from "./prep";

const prep: MeetingPrep = {
  people: [{ id: "u1", name: "Ada", teams: ["Finance"] }],
  guests: [{ domain: "partner.example.org", count: 2 }],
  tasks: [],
  decisions: [{ ref: "LB-3", title: "Budget review for 2027", url: "/logbook/LB-3" }],
  pages: [],
};
const onlyGuests: MeetingPrep = { ...prep, people: [], tasks: [], decisions: [] };

/** Answers each API path with its reply; anything else fails the test. */
function stubApi(replies: Record<string, unknown>) {
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url, "http://localhost").pathname.replace("/api/v1", "");
    if (!(path in replies)) throw new Error(`Unexpected request: ${url}`);
    return new Response(JSON.stringify(replies[path]), { headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function renderWithRouter(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <>{ui}</> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const hour = 3600_000;
const meeting = (id: string, from: number, to: number, attendees: number): Meeting => ({
  id,
  title: `Meeting ${id}`,
  start: new Date(Date.now() + from * hour).toISOString(),
  end: new Date(Date.now() + to * hour).toISOString(),
  allDay: false,
  location: null,
  joinUrl: null,
  url: `https://calendar.example.org/${id}`,
  attendees,
  withOthers: attendees > 1,
  response: "accepted",
});

// The router restores the scroll position, which jsdom doesn't implement.
beforeEach(() => vi.spyOn(window, "scrollTo").mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("meeting prep", () => {
  it("opens the next prep when an ongoing meeting ends and clears the last meeting too", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const fetch = stubApi({
      "/overview/meetings": {
        state: "ok",
        items: [meeting("now", -1, 1, 2), meeting("later", 1, 2, 2)],
      },
      "/overview/meetings/now/prep": prep,
      "/overview/meetings/later/prep": onlyGuests,
    });
    renderWithRouter(<Meetings />);
    await screen.findByText("Ada (Finance) · 2 people from partner.example.org");
    await screen.findByRole("button", { name: "Prepared for you: who is coming" });
    await act(() => vi.advanceTimersByTimeAsync(hour));
    expect(screen.queryByText("Meeting now")).toBeNull();
    expect(screen.getByText("2 people from partner.example.org")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(hour));
    expect(screen.queryByText("Meeting later")).toBeNull();
    expect(screen.getByText("No more meetings today")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("opens the next meeting with others; the others say in one line what is there", async () => {
    const fetch = stubApi({
      "/overview/meetings": {
        state: "ok",
        items: [
          meeting("past", -3, -2, 3),
          meeting("alone", 1, 2, 1),
          meeting("next", 2, 3, 4),
          meeting("later", 4, 5, 3),
        ],
      } satisfies MeetingList,
      "/overview/meetings/next/prep": prep,
      "/overview/meetings/later/prep": onlyGuests,
    });
    renderWithRouter(<Meetings />);

    const rows = await screen.findAllByRole("listitem");
    const row = (id: string) => rows.find((item) => within(item).queryByText(`Meeting ${id}`))!;
    await waitFor(() =>
      expect(
        within(row("later")).getByRole("button", { name: "Prepared for you: who is coming" }),
      ).toBeInTheDocument(),
    );
    // Without others there is nothing to prepare, and nothing is asked.
    expect(within(row("alone")).queryByRole("button")).not.toBeInTheDocument();
    expect(fetch.mock.calls.map(([url]) => String(url))).not.toContainEqual(
      expect.stringContaining("/alone/"),
    );

    expect(screen.queryByText("Meeting past")).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).not.toContainEqual(expect.stringContaining("/past/"));
    const next = within(row("next"));
    expect(next.getByRole("button", { name: "Prepared for you: 1 decision" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(next.getByText("Ada (Finance) · 2 people from partner.example.org")).toBeInTheDocument();
    expect(next.queryByRole("heading", { name: "Open between you" })).not.toBeInTheDocument();
    expect(next.getByRole("link", { name: "LB-3 Budget review for 2027" })).toHaveAttribute(
      "href",
      "/logbook/LB-3",
    );
    expect(next.getByText("Only what you may read. Nothing goes to the AI model.")).toBeInTheDocument();
  });

  it("reads a meeting's prep in Coming up only when it opens", async () => {
    const fetch = stubApi({ "/overview/meetings/e1/prep": onlyGuests });
    const item = { id: "e1" } as AgendaItem;
    renderWithRouter(<MeetingDetails item={item} />);
    const button = await screen.findByRole("button", { name: "Prepared for you" });
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(await screen.findByText("2 people from partner.example.org")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Prepared for you: who is coming" })).toBeInTheDocument();
  });
});
