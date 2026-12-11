import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectedAppList } from "@hub/shared/api/agents";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { ConnectedAppsCard } from "./apps-card";

const MCP_URL = "https://hub.example.org/mcp";
const claude = {
  id: "0b5a3e5e-3c1f-4d8e-9f3a-555555555555",
  name: "Claude",
  clientHost: "claude.ai",
  connectedAt: "2026-12-01T09:00:00.000Z",
  lastUsedAt: null,
};
const list = (items: ConnectedAppList["items"]): ConnectedAppList => ({ items, mcpUrl: MCP_URL });

afterEach(() => vi.unstubAllGlobals());

describe("ConnectedAppsCard", () => {
  it("shows the address to add and says when no app is connected", async () => {
    stubFetch({ body: list([]) });
    renderWithProviders(<ConnectedAppsCard />);
    expect(await screen.findByText(MCP_URL)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByText("No app is connected.")).toBeInTheDocument();
  });

  it("asks before disconnecting an app", async () => {
    const fetch = stubFetch({ body: list([claude]) }, { status: 204 }, { body: list([]) });
    renderWithProviders(<ConnectedAppsCard />);
    const row = (await screen.findByText("Claude")).closest("li")!;
    expect(within(row).getByText("claude.ai")).toBeInTheDocument();
    expect(within(row).getByText(/not used yet/)).toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Disconnect Claude?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.getByText("No app is connected.")).toBeInTheDocument());
    expect(fetch.mock.calls[1]![0]).toBe(`/api/v1/agents/apps/${claude.id}`);
    expect(fetch.mock.calls[1]![1]?.method).toBe("DELETE");
  });
});
