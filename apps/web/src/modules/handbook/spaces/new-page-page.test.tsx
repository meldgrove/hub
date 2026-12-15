import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, openApp, returnToTab, startServer } from "@/test-app";
import { space } from "../test-data";

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps a new page's text when reading the space again fails", async () => {
  const server = startServer({
    "GET /handbook/spaces/it": () => ({ body: space }),
    "GET /handbook/spaces/it/tree": () => ({ body: { items: [] } }),
  });
  const { client } = openApp("/handbook/it/-/new");
  fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "New guide" } });

  later(31_000);
  server.failing = 502;
  await returnToTab(client);
  expect(client.getQueryState(["handbook", "space", "it"])?.status).toBe("error");
  expect(screen.getByLabelText("Title")).toHaveValue("New guide");
});
