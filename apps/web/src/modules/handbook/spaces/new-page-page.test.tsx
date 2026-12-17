import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, openApp, returnToTab, startServer } from "@/test-app";
import { changeSet, space } from "../test-data";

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

it("asks for the change set's title once, and sends it for review with the page in it", async () => {
  const server = startServer({
    "GET /handbook/spaces/it": () => ({ body: space }),
    "GET /handbook/spaces/it/tree": () => ({ body: { items: [] } }),
    "POST /handbook/change-sets": () => ({ body: changeSet }),
    "PUT /handbook/change-sets/12/pages": () => ({ status: 502 }),
    "POST /handbook/change-sets/12/submit": () => ({ body: changeSet }),
    "GET /handbook/change-sets/12": () => ({ body: changeSet }),
  });
  const { router } = openApp("/handbook/it/-/new?changeSet=new");
  fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "New guide" } });
  fireEvent.click(screen.getByRole("button", { name: "Save suggestion" }));
  fireEvent.click(await screen.findByRole("button", { name: "Send for review" }));

  // The change set is there, but the page did not get into it: nobody is asked to review it yet.
  const writes = () => server.requests.filter((sent) => sent.method !== "GET").map((sent) => sent.path);
  const [create, put, submit] = ["", "/12/pages", "/12/submit"].map((end) => `/handbook/change-sets${end}`);
  await waitFor(() => expect(writes()).toEqual([create, put]));
  await waitFor(() => expect(screen.getByLabelText("Title")).not.toHaveAttribute("readonly"));

  server.routes["PUT /handbook/change-sets/12/pages"] = () => ({ body: changeSet });
  fireEvent.click(screen.getByRole("button", { name: "Save suggestion" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/handbook/changes/12"));
  expect(writes()).toEqual([create, put, put, submit]);
});

it("does not replace a page that someone else added to the change set at the same address", async () => {
  const server = startServer({
    "GET /handbook/spaces/it": () => ({ body: space }),
    "GET /handbook/spaces/it/tree": () => ({ body: { items: [] } }),
    "GET /handbook/change-sets/12": () => ({ body: changeSet }),
    "PUT /handbook/change-sets/12/pages": (body) =>
      (body as { itemVersion?: string | null }).itemVersion === null
        ? {
            status: 409,
            body: {
              error: { code: "item_changed", message: "Changed" },
              current: { version: "v1", action: "create", baseRevision: null, markdown: "", updatedBy: null },
            },
          }
        : { body: changeSet },
  });
  openApp("/handbook/it/-/new?changeSet=12");
  fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "New guide" } });
  fireEvent.click(screen.getByRole("button", { name: "Save suggestion" }));
  await waitFor(() => expect(server.requests.map((request) => request.method)).toContain("PUT"));
  expect((await screen.findAllByText(/A page with the path “new-guide” exists already/))[0]).toBeVisible();
  expect(screen.getByLabelText("Title")).toHaveValue("New guide");
});

it.each([
  { path: "/handbook/it/-/new", button: "Create page", request: "POST /handbook/spaces/it/pages" },
  {
    path: "/handbook/it/-/new?changeSet=12",
    button: "Save suggestion",
    request: "PUT /handbook/change-sets/12/pages",
  },
  {
    path: "/handbook/it/-/new?changeSet=12",
    button: "Save suggestion",
    request: "GET /handbook/spaces/it/pages/by-path",
  },
])("takes no text while it is being saved: $request", async ({ path, button, request }) => {
  let answer = (_: { status: number }) => {};
  const server = startServer({
    "GET /handbook/spaces/it": () => ({ body: space }),
    "GET /handbook/spaces/it/tree": () => ({ body: { items: [] } }),
    "GET /handbook/change-sets/12": () => ({ body: changeSet }),
    [request]: () => new Promise<{ status: number }>((resolve) => (answer = resolve)),
  });
  openApp(path);
  fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "New guide" } });
  expect(screen.getByLabelText("Title")).not.toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: button }));
  const [method, address] = request.split(" ");
  await waitFor(() =>
    expect(server.requests).toContainEqual(expect.objectContaining({ method, path: address })),
  );
  expect(screen.getByLabelText("Title")).toHaveAttribute("readonly");
  answer({ status: 502 });
  await waitFor(() => expect(screen.getByLabelText("Title")).not.toHaveAttribute("readonly"));
  expect(screen.getByLabelText("Title")).toHaveValue("New guide");
});
