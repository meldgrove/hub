import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiSettings } from "@hub/shared/api/brief";
import { renderWithProviders, stubFetch } from "@/test-utils";
import { AiPage } from "./ai-page";

afterEach(() => vi.unstubAllGlobals());

const none: AiSettings = {
  configured: false,
  kind: null,
  baseUrl: null,
  model: null,
  apiKeyHint: null,
  updatedAt: null,
};
const mistral: AiSettings = {
  configured: true,
  kind: "mistral",
  baseUrl: null,
  model: "mistral-large-latest",
  apiKeyHint: "…abcd",
  updatedAt: "2026-12-10T08:00:00Z",
};

describe("AiPage", () => {
  it("sets up a model with its key", async () => {
    const fetch = stubFetch({ body: none }, { body: mistral });
    renderWithProviders(<AiPage />);
    expect(await screen.findByText(/Not set up/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Model name"), "mistral-large-latest");
    await userEvent.type(screen.getByLabelText("API key"), "sk-test-1234abcd");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe("/api/v1/ai");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: "mistral",
      baseUrl: null,
      model: "mistral-large-latest",
      apiKey: "sk-test-1234abcd",
    });
    expect(await screen.findByText(/Mistral AI, mistral-large-latest/)).toBeInTheDocument();
  });

  it("keeps the stored key unless replaced, and checks the model", async () => {
    const fetch = stubFetch(
      { body: mistral },
      { body: { ...mistral, model: "mistral-small-latest" } },
      { body: { ok: true, message: "mistral-small-latest answered", latencyMs: 420 } },
    );
    renderWithProviders(<AiPage />);
    expect(await screen.findByText("Stored (…abcd)", { exact: false })).toBeInTheDocument();
    const model = screen.getByLabelText("Model name");
    await userEvent.clear(model);
    await userEvent.type(model, "mistral-small-latest");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).not.toHaveProperty("apiKey");

    await userEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(await screen.findByText("mistral-small-latest answered")).toBeInTheDocument();
  });

  it("asks for the key again when the address changes", async () => {
    const fetch = stubFetch({ body: mistral }, { body: { ...mistral, apiKeyHint: "…wxyz" } });
    renderWithProviders(<AiPage />);
    expect(await screen.findByText("Stored (…abcd)", { exact: false })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("API address"), "https://llm.example.org/v1");
    expect(screen.queryByText("Stored (…abcd)", { exact: false })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("API key"), "sk-other-wxyz");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toMatchObject({
      baseUrl: "https://llm.example.org/v1",
      apiKey: "sk-other-wxyz",
    });
  });
});
