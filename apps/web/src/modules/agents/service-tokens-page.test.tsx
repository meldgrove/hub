import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServiceToken, ServiceTokenList } from "@hub/shared/api/agents";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { ServiceTokensPage } from "./service-tokens-page";

const SEARCH_URL = "https://hub.example.org/api/v1/knowledge/search";
const crew: ServiceToken = {
  id: "0b5a3e5e-3c1f-4d8e-9f3a-666666666666",
  name: "Crew",
  prefix: "hub_svc_Ab3d…",
  createdBy: "ada@example.org",
  createdAt: "2026-12-01T09:00:00.000Z",
  lastUsedAt: null,
  expiresAt: "2027-03-01T09:00:00.000Z",
};
const list = (items: ServiceToken[]): ServiceTokenList => ({ items, searchUrl: SEARCH_URL });

afterEach(() => vi.unstubAllGlobals());

describe("ServiceTokensPage", () => {
  it("shows the address bots search and creates a token, whose secret it shows once", async () => {
    const secret = "hub_svc_Ab3dsecretsecretsecretsecretsecretsecr";
    const fetch = stubFetch(
      { body: list([]) },
      { status: 201, body: { ...crew, secret } },
      { body: list([crew]) },
    );
    renderWithProviders(<ServiceTokensPage />);
    expect(await screen.findByText(SEARCH_URL)).toBeInTheDocument();
    expect(screen.getByText("No service tokens yet")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "New token" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Name"), "  Crew ");
    await userEvent.selectOptions(within(dialog).getByLabelText("Expires"), "In 1 year");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create token" }));

    const shown = await screen.findByRole("dialog", { name: "Copy the token now" });
    expect(within(shown).getByLabelText("Token")).toHaveValue(secret);
    expect(fetch.mock.calls[1]![0]).toBe("/api/v1/agents/service-tokens");
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual({ name: "Crew", expiresInDays: 365 });

    await userEvent.click(within(shown).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const row = (await screen.findByText("hub_svc_Ab3d…")).closest("tr")!;
    expect(within(row).getByText("Crew")).toBeInTheDocument();
    expect(within(row).getByText("Not used yet")).toBeInTheDocument();
    expect(screen.queryByDisplayValue(secret)).not.toBeInTheDocument();
  });

  it("asks before revoking a token and marks expired ones", async () => {
    const old = {
      ...crew,
      id: "0b5a3e5e-3c1f-4d8e-9f3a-777777777777",
      name: "Old bot",
      expiresAt: "2026-01-01T00:00:00.000Z",
    };
    const fetch = stubFetch({ body: list([crew, old]) }, { status: 204 }, { body: list([old]) });
    renderWithProviders(<ServiceTokensPage />);
    const oldRow = (await screen.findByText("Old bot")).closest("tr")!;
    expect(within(oldRow).getByText("Expired")).toBeInTheDocument();
    const row = screen.getByText("Crew").closest("tr")!;
    expect(within(row).queryByText("Expired")).not.toBeInTheDocument();

    await userEvent.click(within(row).getByRole("button", { name: "Revoke Crew" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Revoke “Crew”?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(screen.queryByText("Crew")).not.toBeInTheDocument());
    expect(fetch.mock.calls[1]![0]).toBe(`/api/v1/agents/service-tokens/${crew.id}`);
    expect(fetch.mock.calls[1]![1]?.method).toBe("DELETE");
  });
});
