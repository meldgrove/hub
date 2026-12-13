import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OauthRequest } from "@hub/shared/api/agents";
import { renderWithProviders } from "@/test-utils";
import { ConsentPage } from "./consent-page";

const REQUEST_ID = "0b5a3e5e-3c1f-4d8e-9f3a-444444444444";

const request: OauthRequest = {
  id: REQUEST_ID,
  clientName: "Claude",
  clientHost: "claude.ai",
  redirectHost: "claude.ai",
  registration: "metadata_document",
  expiresAt: "2026-12-11T10:10:00.000Z",
  activityLogged: true,
};

/** The value next to a label in the facts list ("Identified by", "Returns to"). */
function fact(label: string) {
  const term = screen.getByText(label, { selector: "dt" });
  return within(term.parentElement!).getByRole("definition");
}

type Reply = { status?: number; body?: unknown };

/** Answers by method and path, whatever the order of the requests. */
function routeFetch(routes: Record<string, Reply>) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    const reply = routes[`${init?.method ?? "GET"} ${url.split("?")[0]}`] ?? {
      status: 500,
      body: { error: { code: "internal_error", message: "No reply" } },
    };
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const authConfig = { body: { appName: "Hub", providerName: "Keycloak" } };

afterEach(() => vi.unstubAllGlobals());

describe("ConsentPage", () => {
  it("connects and returns to the app", async () => {
    const redirectUrl = "https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz";
    const fetch = routeFetch({
      "GET /api/v1/auth-config": authConfig,
      [`GET /api/v1/agents/requests/${REQUEST_ID}`]: { body: request },
      [`POST /api/v1/agents/requests/${REQUEST_ID}`]: { body: { redirectUrl } },
    });
    const onRedirect = vi.fn();
    renderWithProviders(<ConsentPage requestId={REQUEST_ID} onRedirect={onRedirect} />);

    expect(await screen.findByRole("heading", { name: "Connect Claude to Hub?" })).toBeInTheDocument();
    expect(fact("Identified by")).toHaveTextContent("claude.ai");
    expect(fact("Returns to")).toHaveTextContent("claude.ai");
    expect(screen.getByText(/claude.ai published this app's details/)).toBeInTheDocument();
    expect(screen.queryByText("Not verified")).not.toBeInTheDocument();
    expect(screen.getByText(/never delete anything/)).toBeInTheDocument();
    expect(screen.getByText(/suggest Handbook changes and draft meeting notes/)).toBeInTheDocument();
    expect(
      screen.getByText("Superadmins can see what the app searches for, opens and changes in the Hub."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));

    await vi.waitFor(() => expect(onRedirect).toHaveBeenCalledWith(redirectUrl));
    const decision = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(decision![0]).toBe(`/api/v1/agents/requests/${REQUEST_ID}`);
    expect(JSON.parse(decision![1]!.body as string)).toEqual({ approve: true });
  });

  it("keeps the request id inside the requests path", async () => {
    const fetch = routeFetch({ "GET /api/v1/auth-config": authConfig });
    renderWithProviders(<ConsentPage requestId="../../brief" onRedirect={vi.fn()} />);
    await vi.waitFor(() =>
      expect(fetch.mock.calls.map(([url]) => url)).toContain("/api/v1/agents/requests/..%2F..%2Fbrief"),
    );
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain("/api/v1/brief");
  });

  it("marks an app that registered itself as not verified, and cancels", async () => {
    const redirectUrl = "https://claude.example.org/cb?error=access_denied";
    const fetch = routeFetch({
      "GET /api/v1/auth-config": authConfig,
      [`GET /api/v1/agents/requests/${REQUEST_ID}`]: {
        body: {
          ...request,
          clientHost: null,
          redirectHost: "claude.example.org",
          registration: "dynamic",
          activityLogged: false,
        },
      },
      [`POST /api/v1/agents/requests/${REQUEST_ID}`]: { body: { redirectUrl } },
    });
    const onRedirect = vi.fn();
    renderWithProviders(<ConsentPage requestId={REQUEST_ID} onRedirect={onRedirect} />);

    expect(await screen.findByText("Not verified")).toBeInTheDocument();
    expect(fact("Returns to")).toHaveTextContent("claude.example.org");
    expect(screen.getByText(/its name is its own claim/)).toBeInTheDocument();
    // Without the activity log, nothing to tell.
    expect(screen.queryByText(/Superadmins can see/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await vi.waitFor(() => expect(onRedirect).toHaveBeenCalledWith(redirectUrl));
    const decision = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(decision![1]!.body as string)).toEqual({ approve: false });
  });

  it("says so when the sign-in expired", async () => {
    routeFetch({
      "GET /api/v1/auth-config": authConfig,
      [`GET /api/v1/agents/requests/${REQUEST_ID}`]: {
        status: 404,
        body: { error: { code: "not_found", message: "This sign-in request expired" } },
      },
    });
    renderWithProviders(<ConsentPage requestId={REQUEST_ID} onRedirect={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "This sign-in has expired" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
  });
});

describe("Optional CRM access", () => {
  it.each([false, true])("sends a CRM approval only on an explicit opt-in (%s)", async (approve) => {
    const binding = "a".repeat(64);
    const route = "/api/v1/agents/requests/" + REQUEST_ID;
    const fetch = routeFetch({
      "GET /api/v1/auth-config": authConfig,
      ["GET " + route]: {
        body: { ...request, crm: { origin: "https://crm.example.org", account: "Alex", binding } },
      },
      ["POST " + route]: { body: { redirectUrl: "https://claude.example.org/return" } },
    });
    const onRedirect = vi.fn();
    renderWithProviders(<ConsentPage requestId={REQUEST_ID} onRedirect={onRedirect} />);
    const checkbox = await screen.findByRole("checkbox");
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText(/AI provider receives names and links visible to Alex/)).toBeInTheDocument();
    if (approve) await userEvent.click(checkbox);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await vi.waitFor(() => expect(onRedirect).toHaveBeenCalled());
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post![1]!.body))).toStrictEqual(
      approve ? { approve: true, crmBinding: binding } : { approve: true },
    );
  });
});
