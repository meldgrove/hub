import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeetingList, TaskList } from "@hub/shared/api/overview";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { Meetings, Tasks } from "./day";

afterEach(() => vi.unstubAllGlobals());

describe("overview sources", () => {
  it("offers to connect Google", async () => {
    stubFetch({ body: { state: "not_connected", items: [] } satisfies MeetingList });
    renderWithProviders(<Meetings />);
    expect(await screen.findByText("Connect Google")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeInTheDocument();
  });

  it("lists meetings with their join link", async () => {
    stubFetch({
      body: {
        state: "ok",
        items: [
          {
            id: "a",
            title: "Planning",
            start: new Date(Date.now() - 3_600_000).toISOString(),
            end: new Date(Date.now() + 3_600_000).toISOString(),
            allDay: false,
            location: "Room 1",
            joinUrl: "https://meet.example.org/abc",
            url: "https://calendar.example.org/a",
            attendees: 3,
            withOthers: true,
            response: "accepted",
          },
        ],
      } satisfies MeetingList,
    });
    renderWithProviders(<Meetings />);
    expect(await screen.findByRole("link", { name: "Planning" })).toHaveAttribute(
      "href",
      "https://calendar.example.org/a",
    );
    expect(screen.getByText("Room 1 · 3 people")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Join" })).toHaveAttribute(
      "href",
      "https://meet.example.org/abc",
    );
  });

  it("explains when no task database was found", async () => {
    stubFetch({ body: { state: "ok", items: [], sources: 0 } satisfies TaskList });
    renderWithProviders(<Tasks timeZone="Europe/Berlin" />);
    expect(await screen.findByText("No task database found")).toBeInTheDocument();
  });

  it("marks overdue tasks", async () => {
    stubFetch({
      body: {
        state: "ok",
        sources: 1,
        items: [
          {
            id: "t",
            title: "Report",
            url: "https://notion.example.org/t",
            status: "In progress",
            due: "2020-01-02",
            source: "Tasks",
          },
        ],
      } satisfies TaskList,
    });
    renderWithProviders(<Tasks timeZone="Europe/Berlin" />);
    expect(await screen.findByText("Due 2 Jan 2020")).toBeInTheDocument();
    expect(screen.getByText("Tasks · In progress")).toBeInTheDocument();
  });
});
