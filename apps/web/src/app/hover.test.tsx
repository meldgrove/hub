import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { openApp, startServer } from "@/test-app";

afterEach(() => vi.unstubAllGlobals());

it("reads a page's data when its link is opened, not when it is hovered", async () => {
  const server = startServer({
    "GET /logbook/timeline": () => ({ body: { items: [], page: 1, hasMore: false } }),
  });
  await openApp("/settings");
  const link = (await screen.findAllByRole("link", { name: "Logbook" }))[0]!;
  const reads = () => server.requests.filter(({ path }) => path === "/logbook/timeline").length;
  fireEvent.mouseEnter(link);
  fireEvent.mouseOver(link);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(reads()).toBe(0);
  fireEvent.click(link);
  await waitFor(() => expect(reads()).toBe(1));
});
