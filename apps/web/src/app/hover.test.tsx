import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { openApp, startServer } from "@/test-app";

const meetingsCode = vi.hoisted(() => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  return { arrive, arrived };
});
vi.mock("@/modules/meetings/meetings-page", async (original) => {
  const page = await original();
  await meetingsCode.arrived;
  return page;
});

afterEach(() => vi.unstubAllGlobals());

async function hover(name: string) {
  const link = (await screen.findAllByRole("link", { name }))[0]!;
  fireEvent.mouseEnter(link);
  fireEvent.mouseOver(link);
  await new Promise((resolve) => setTimeout(resolve, 300));
  return link;
}

it("reads a page's data when its link is opened, not when it is hovered", async () => {
  const server = startServer({
    "GET /logbook/timeline": () => ({ body: { items: [], page: 1, hasMore: false } }),
  });
  await openApp("/settings");
  const reads = () => server.requests.filter(({ path }) => path === "/logbook/timeline").length;
  const link = await hover("Logbook");
  expect(reads()).toBe(0);
  fireEvent.click(link);
  await waitFor(() => expect(reads()).toBe(1));
});

it("reads the data at once when a link is opened while its hover still loads the code", async () => {
  const server = startServer({ "GET /meetings/logs": () => ({ body: { items: [], more: false } }) });
  await openApp("/settings");
  const reads = () => server.requests.filter(({ path }) => path === "/meetings/logs").length;
  const link = await hover("Meetings");
  expect(reads()).toBe(0);
  fireEvent.click(link);
  try {
    await waitFor(() => expect(reads()).toBe(1));
  } finally {
    meetingsCode.arrive();
  }
  await screen.findByRole("heading", { level: 1, name: "Meetings" });
});
