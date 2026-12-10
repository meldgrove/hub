import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectionList } from "@hub/shared/api/connections";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { ConnectionsCard } from "./connections-card";

const list = (items: Partial<ConnectionList["items"][number]>[]): ConnectionList => ({
  items: items.map((item, index) => ({
    provider: index === 0 ? "google" : "notion",
    available: true,
    status: null,
    account: null,
    missing: [],
    connectedAt: null,
    ...item,
  })),
});

afterEach(() => vi.unstubAllGlobals());

describe("ConnectionsCard", () => {
  it("shows each account's state", async () => {
    stubFetch({
      body: list([
        { status: "connected", account: "ada@example.org", missing: ["email"] },
        { available: false },
      ]),
    });
    renderWithProviders(<ConnectionsCard />);
    expect(await screen.findByText("Connected: ada@example.org")).toBeInTheDocument();
    expect(screen.getByText("Not allowed: Gmail. Connect again and allow it.")).toBeInTheDocument();
    expect(screen.getByText("Not set up on this Hub. Ask your IT team.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect again" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Disconnect" })).toHaveLength(1);
  });

  it("sends the browser to the consent page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetch = stubFetch(
      { body: list([{}, {}]) },
      { body: { url: "https://accounts.google.com/o/oauth2/v2/auth?state=s" } },
    );
    renderWithProviders(<ConnectionsCard />);
    const google = (await screen.findByText("Google")).closest("li")!;
    await userEvent.click(within(google).getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=s"),
    );
    expect(fetch.mock.calls[1]![0]).toBe("/api/v1/connections/google/start");
    expect(fetch.mock.calls[1]![1]?.method).toBe("POST");
  });

  it("asks before disconnecting", async () => {
    const fetch = stubFetch(
      { body: list([{ status: "connected", account: "ada@example.org" }, {}]) },
      { status: 204 },
      { body: list([{}, {}]) },
    );
    renderWithProviders(<ConnectionsCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Disconnect Google?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(fetch.mock.calls[1]![1]?.method).toBe("DELETE"));
    expect(fetch.mock.calls[1]![0]).toBe("/api/v1/connections/google");
  });
});
