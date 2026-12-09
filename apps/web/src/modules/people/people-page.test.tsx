import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PeopleList } from "@hub/shared/api/users";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { PeoplePage } from "./people-page";

const programs = { id: "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d", name: "Programs" };
const finance = { id: "8b2c3d4e-5f6a-4b7c-9d8e-1f2a3b4c5d6e", name: "Finance" };

const list: PeopleList = {
  items: [
    {
      id: "0b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      name: "Kim Example",
      email: "kim@example.org",
      image: null,
      teams: [programs],
    },
    {
      id: "1c6d7e2f-2a3b-4c4d-9e5f-6a7b8c9d0e1f",
      name: "Sam Sample",
      email: "sam@example.org",
      image: null,
      teams: [],
    },
  ],
  teams: [finance, programs],
};

afterEach(() => vi.unstubAllGlobals());

describe("PeoplePage", () => {
  it("lists people with their teams and offers the teams as a filter", async () => {
    stubFetch({ body: list });
    const onSearch = vi.fn();
    renderWithProviders(<PeoplePage q="" team={undefined} onSearch={onSearch} />);

    const kim = (await screen.findByText("Kim Example")).closest("li")!;
    expect(within(kim).getByText("Programs")).toBeInTheDocument();
    expect(within(kim).getByRole("link", { name: "Email Kim Example" })).toHaveAttribute(
      "href",
      "mailto:kim@example.org",
    );
    expect(screen.getByRole("status")).toHaveTextContent("2 people");

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Team" }), "Finance");
    expect(onSearch).toHaveBeenCalledWith({ q: undefined, team: finance.id });
  });

  it("passes the search and the team to the server", async () => {
    const fetch = stubFetch({ body: { items: [], teams: [programs] } });
    renderWithProviders(<PeoplePage q="zed" team={programs.id} onSearch={vi.fn()} />);

    expect(await screen.findByText("No one matches “zed”")).toBeInTheDocument();
    const url = new URL(fetch.mock.calls[0]![0], "http://localhost");
    expect(url.pathname).toBe("/api/v1/people");
    expect(url.searchParams.get("q")).toBe("zed");
    expect(url.searchParams.get("team")).toBe(programs.id);
  });
});
