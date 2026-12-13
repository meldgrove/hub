import type { ReactNode } from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { ConnectionsCard } from "./connections-card";
import { CrmSearchPage } from "./crm-search";
import { CrmAdminPage } from "./crm-admin";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

const origin = "https://crm.example.org";
const binding = "a".repeat(64);
const account = { origin, account: "Alex", binding, connected: true, pending: null };
const connections = { body: { items: [], crm: account } };
const contacts = [{ name: "River Gray", url: origin + "/contacts/1" }];

afterEach(() => vi.unstubAllGlobals());

describe("CRM permissions", () => {
  it("shows a fixed origin and requires a separate organisation choice for AI", async () => {
    const fetch = stubFetch(
      { body: { origin, enabled: false, ai: false } },
      { body: { origin, enabled: true, ai: false } },
    );
    renderWithProviders(<CrmAdminPage />);
    const [people, ai] = await screen.findAllByRole("switch");
    expect(screen.getByText(/https:\/\/crm.example.org/)).toBeInTheDocument();
    expect(people).not.toBeChecked();
    expect(ai).toBeDisabled();
    await userEvent.click(people!);
    expect(ai).toBeEnabled();
    expect(ai).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toStrictEqual({ enabled: true, ai: false });
  });
  it("shows the CRM account and installation for confirmation before allowing searches", async () => {
    const pending = { id: "123", name: "Alex" };
    const fetch = stubFetch(
      { body: { items: [], crm: { origin, binding: null, account: null, pending, connected: false } } },
      { status: 204 },
      connections,
    );
    renderWithProviders(<ConnectionsCard />);
    expect(
      await screen.findByText("Connect the CRM account Alex at https://crm.example.org?"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Connect account" }));
    expect(await screen.findByRole("link", { name: "Search CRM" })).toHaveAttribute("href", "/crm");
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toStrictEqual({
      id: pending.id,
      approve: true,
    });
  });
});

describe("CRM search", () => {
  it("only sends a submitted name in a POST, clears results immediately on edit and distinguishes no matches", async () => {
    const fetch = stubFetch(connections, { body: { contacts } }, { body: { contacts: [] } });
    renderWithProviders(<CrmSearchPage />);
    const input = await screen.findByRole("searchbox");
    await userEvent.type(input, "Gray");
    expect(fetch).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Enter}");
    const link = await screen.findByRole("link", { name: /River Gray/ });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe("/api/v1/connections/crm/search");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toStrictEqual({ query: "Gray", binding });
    await userEvent.type(input, "s");
    expect(link).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("No matching contacts.")).toBeInTheDocument();
  });
  it("drops an answer that arrives after the name changed", async () => {
    const fetch = stubFetch(connections);
    renderWithProviders(<CrmSearchPage />);
    const input = await screen.findByRole("searchbox");
    const pending = Promise.withResolvers<Response>();
    fetch.mockImplementationOnce(() => pending.promise);
    await userEvent.type(input, "Gray{Enter}");
    await userEvent.type(input, "s");
    expect(fetch.mock.calls[1]![1]?.signal?.aborted).toBe(true);
    pending.resolve(Response.json({ contacts }));
    await pending.promise;
    expect(screen.queryByText("River Gray")).not.toBeInTheDocument();
  });
  it.each([
    [403, "crm_denied", /Access denied/],
    [409, "crm_reconnect", /access has expired/],
    [503, "crm_unavailable", /temporarily unavailable/],
    [429, "crm_rate_limit", /Try again in 9 seconds/],
  ] as const)("shows a distinct state for %s", async (status, code, message) => {
    stubFetch(connections, { status, body: { error: { code }, retryAfter: 9 } });
    renderWithProviders(<CrmSearchPage />);
    await userEvent.type(await screen.findByRole("searchbox"), "Gray{Enter}");
    expect(await screen.findByText(message)).toBeInTheDocument();
    if (status === 429) expect(screen.getByRole("button", { name: "Search CRM" })).toBeDisabled();
  });
});
