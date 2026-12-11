import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActivityEntry, ActivityList } from "@hub/shared/api/agents";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { ActivityPage } from "./activity-page";

const entry = (overrides: Partial<ActivityEntry>): ActivityEntry => ({
  id: "0b5a3e5e-3c1f-4d8e-9f3a-888888888888",
  createdAt: "2026-12-11T09:00:00.000Z",
  actor: "Ada Lovelace",
  channel: "app",
  client: "Claude",
  action: "search",
  query: "travel expenses",
  results: 3,
  ms: 42,
  ...overrides,
});
const list = (items: ActivityEntry[], days = 90): ActivityList => ({ items, total: items.length, days });

afterEach(() => vi.unstubAllGlobals());

describe("ActivityPage", () => {
  it("lists what apps and bots asked, and finds words in it", async () => {
    const bot = entry({
      id: "0b5a3e5e-3c1f-4d8e-9f3a-999999999999",
      actor: "Crew",
      channel: "bot",
      client: null,
      query: "vpn",
      results: 0,
    });
    const failed = entry({ id: "0b5a3e5e-3c1f-4d8e-9f3a-777777777777", query: "budget", results: null });
    const fetch = stubFetch({ body: list([entry({}), bot, failed]) }, { body: list([bot]) });
    renderWithProviders(<ActivityPage />);

    expect(await screen.findByText(/Entries are kept 90 days\./)).toBeInTheDocument();
    const app = screen.getByText("travel expenses").closest("tr")!;
    expect(within(app).getByText("Ada Lovelace")).toBeInTheDocument();
    expect(within(app).getByText("Claude")).toBeInTheDocument();
    expect(within(app).getByText("Search")).toBeInTheDocument();
    expect(within(app).getByText("42 ms")).toBeInTheDocument();
    const row = screen.getByText("vpn").closest("tr")!;
    expect(within(row).getByText("Crew")).toBeInTheDocument();
    expect(within(row).getByText("Bot")).toBeInTheDocument();
    expect(within(row).getByText("0")).toBeInTheDocument();
    const broken = screen.getByText("budget").closest("tr")!;
    expect(within(broken).getByText("Failed")).toBeInTheDocument();

    await userEvent.type(screen.getByRole("searchbox", { name: "Find a person, app or search" }), "crew");
    await waitFor(() => expect(screen.queryByText("travel expenses")).not.toBeInTheDocument());
    expect(String(fetch.mock.calls.at(-1)![0])).toBe("/api/v1/agents/activity?limit=50&offset=0&q=crew");
  });

  it("says when the log is off or empty", async () => {
    stubFetch({ body: list([], 0) });
    renderWithProviders(<ActivityPage />);
    expect(await screen.findByText(/The activity log is off/)).toBeInTheDocument();
    expect(screen.getByText("Nothing asked yet")).toBeInTheDocument();
    expect(screen.queryByText(/Entries are kept/)).not.toBeInTheDocument();
  });
});
