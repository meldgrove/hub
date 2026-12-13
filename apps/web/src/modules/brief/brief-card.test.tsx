import type { ReactNode } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BriefState } from "@hub/shared/api/brief";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { briefRefetchInterval } from "./api";
import { BriefCard } from "./brief-card";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: (props: { to: string; hash?: string; children: ReactNode }) => (
    <a href={props.hash ? `${props.to}#${props.hash}` : props.to}>{props.children}</a>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const ready: BriefState = {
  state: "ready",
  scheduledAt: null,
  brief: {
    date: "2026-12-10",
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    summary: "A calm day with one review.",
    points: [
      { text: "Prepare the budget review.", kind: "meeting", url: "https://calendar.example.org/1" },
      { text: "Think about next year.", kind: null, url: null },
      { text: "Laptops may now cost up to 1,600 EUR.", kind: "decision", url: "/logbook/LB-7" },
    ],
    unread: ["notion"],
  },
};

describe("BriefCard", () => {
  it("stays hidden without an AI model", async () => {
    const fetch = stubFetch({ body: { state: "unavailable", brief: null, scheduledAt: null } });
    const { container } = renderWithProviders(<BriefCard />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("shows the brief with links from the data, and what it could not read", async () => {
    stubFetch({ body: ready });
    renderWithProviders(<BriefCard />);
    expect(await screen.findByText("A calm day with one review.")).toBeInTheDocument();
    expect(screen.getByText(/Written 5 minutes ago by AI/)).toBeInTheDocument();
    const [meeting, decision] = screen.getAllByRole("link", { name: "Open" });
    expect(meeting).toHaveAttribute("href", "https://calendar.example.org/1");
    expect(meeting).toHaveAttribute("target", "_blank");
    // A decision is the Hub's own page: it opens here.
    expect(decision).toHaveAttribute("href", "/logbook/LB-7");
    expect(decision).not.toHaveAttribute("target");
    expect(screen.getByText("Think about next year.")).toBeInTheDocument();
    expect(screen.getByText(/Could not read all the data from Notion/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Brief settings" })).toHaveAttribute("href", "/settings#brief");
    // Written minutes ago: not again yet.
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
  });

  it("offers to write again once the brief is ten minutes old, also on an open page", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    try {
      stubFetch({ body: ready });
      renderWithProviders(<BriefCard />);
      expect(await screen.findByText("A calm day with one review.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 + 1_000));
      expect(screen.getByRole("button", { name: "Write again" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers to write an older brief again", async () => {
    const createdAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    stubFetch({ body: { ...ready, brief: { ...ready.brief!, createdAt } } });
    renderWithProviders(<BriefCard />);
    expect(await screen.findByRole("button", { name: "Write again" })).toBeInTheDocument();
  });

  it("says when nothing needs the person", async () => {
    stubFetch({ body: { ...ready, brief: { ...ready.brief!, summary: "", points: [], unread: [] } } });
    renderWithProviders(<BriefCard />);
    expect(await screen.findByText("Nothing to summarise")).toBeInTheDocument();
  });

  it("does not claim a quiet day or an AI summary when sources failed", async () => {
    stubFetch({
      body: {
        ...ready,
        brief: { ...ready.brief!, summary: "", points: [], unread: ["calendar", "handbook"] },
      },
    });
    renderWithProviders(<BriefCard />);
    expect(
      await screen.findByText(/Could not read all the data from Google Calendar, Handbook/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing to summarise|Written .* by AI|Gmail/)).toBeNull();
  });

  it("asks for sources instead of offering to write with none", async () => {
    stubFetch({ body: { state: "no_sources", brief: null, scheduledAt: null } });
    renderWithProviders(<BriefCard />);
    expect(await screen.findByText(/Choose at least one source/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write it now" })).toBeNull();
  });

  it("keeps the existing brief and hides Write again while all sources are off", async () => {
    const createdAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    stubFetch({ body: { ...ready, state: "no_sources", brief: { ...ready.brief!, createdAt } } });
    renderWithProviders(<BriefCard />);
    expect(await screen.findByText(/Choose at least one source/)).toBeInTheDocument();
    expect(screen.getByText("A calm day with one review.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
  });

  it("says when the brief comes and writes it on request", async () => {
    const fetch = stubFetch(
      // Later today: a fixed time would pass and break the test.
      {
        body: {
          state: "scheduled",
          brief: null,
          scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      },
      { body: { state: "writing", brief: null, scheduledAt: null } },
    );
    renderWithProviders(<BriefCard />);
    expect(await screen.findByText(/Your brief comes at/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Write it now" }));
    expect(await screen.findByText("Writing your brief…")).toBeInTheDocument();
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe("/api/v1/brief");
    expect(init?.method).toBe("POST");
  });

  it("offers to try again after a failure", async () => {
    stubFetch({ body: { state: "failed", brief: null, scheduledAt: null } });
    renderWithProviders(<BriefCard />);
    expect(await screen.findByText("Your brief could not be written")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("briefRefetchInterval", () => {
  it("asks often while writing, every minute while the worker may still write", () => {
    expect(briefRefetchInterval("writing")).toBe(3_000);
    expect(briefRefetchInterval("scheduled")).toBe(60_000);
    expect(briefRefetchInterval("failed")).toBe(60_000);
    expect(briefRefetchInterval("ready")).toBe(false);
    expect(briefRefetchInterval("off")).toBe(false);
  });
});
