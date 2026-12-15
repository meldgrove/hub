import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSet } from "@hub/shared/api/handbook/changes";
import { routeFetch } from "@/test-utils";
import { ChangeSetPage } from "./change-set-page";

const PAGE_ID = "0b5a3e5e-3c1f-4d8e-9f3a-111111111111";

function changeSet(overrides: Partial<ChangeSet> = {}): ChangeSet {
  return {
    id: "0b5a3e5e-3c1f-4d8e-9f3a-000000000012",
    number: 12,
    space: { slug: "it", name: "IT" },
    title: "Update the VPN guide",
    status: "in_review",
    author: { id: "0b5a3e5e-3c1f-4d8e-9f3a-222222222222", name: "Ada Lovelace", email: "ada@example.org" },
    clientName: "Claude",
    pages: 1,
    createdAt: "2026-11-17T09:00:00.000Z",
    updatedAt: "2026-11-17T10:00:00.000Z",
    mergedAt: null,
    description: "Explains the new client.",
    items: [
      {
        pageId: PAGE_ID,
        action: "update",
        path: "network/vpn",
        fromPath: null,
        title: "VPN",
        baseRevision: 3,
        liveRevision: 3,
        version: "v1",
        added: 4,
        removed: 1,
        conflict: false,
        updatedAt: "2026-11-17T10:00:00.000Z",
        updatedBy: null,
      },
    ],
    itemsVersion: "v-seen",
    checks: [],
    events: [],
    mergedBy: null,
    revertOf: null,
    revertedBy: null,
    permissions: {
      edit: true,
      submit: false,
      review: true,
      merge: true,
      close: true,
      reopen: false,
      revert: false,
      comment: true,
    },
    ...overrides,
  };
}

function renderPage(
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
) {
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/handbook/changes/$number",
    component: () => <ChangeSetPage number={12} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/handbook/changes/12"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("change set page", () => {
  it("offers review actions to editors", async () => {
    routeFetch({ "GET /api/v1/handbook/change-sets/12": { body: changeSet() } });
    renderPage();
    expect(await screen.findByRole("heading", { name: /Update the VPN guide/ })).toBeInTheDocument();
    expect(screen.getByText(/Ada Lovelace via Claude/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request changes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit for review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revert" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      `/handbook/pages/${PAGE_ID}/edit?changeSet=12`,
    );
  });

  it("lets an author without edit rights submit, but not merge", async () => {
    routeFetch({
      "GET /api/v1/handbook/change-sets/12": {
        body: changeSet({
          status: "open",
          permissions: {
            edit: true,
            submit: true,
            review: false,
            merge: false,
            close: true,
            reopen: false,
            revert: false,
            comment: true,
          },
        }),
      },
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Submit for review" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Merge" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request changes" })).not.toBeInTheDocument();
    // Editors only see change sets in review: the author is told so.
    expect(screen.getByText("Not in review yet")).toBeInTheDocument();
    expect(screen.getByText(/editors see this change set once you submit it/)).toBeInTheDocument();
  });

  it("shows the conflicting pages when a merge fails", async () => {
    const fetch = routeFetch({
      "GET /api/v1/handbook/change-sets/12": { body: changeSet() },
      "POST /api/v1/handbook/change-sets/12/merge": {
        status: 409,
        body: {
          error: { code: "merge_conflicts", message: "Some pages changed meanwhile" },
          conflicts: [{ pageId: PAGE_ID, path: "network/vpn", reason: "Changed in the same lines" }],
        },
      },
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Merge" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    const alert = await screen.findByText("These pages changed meanwhile in the same places");
    expect(alert).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "network/vpn" })).toHaveAttribute(
      "href",
      "/handbook/it/network/vpn",
    );
    expect(screen.getByText(/Changed in the same lines/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/handbook/change-sets/12/merge",
      // The changes the editor saw: the server refuses the merge when they changed since.
      expect.objectContaining({ method: "POST", body: JSON.stringify({ itemsVersion: "v-seen" }) }),
    );
  });

  it.each([
    { action: "Merge", path: "merge", result: { status: "merged" as const } },
    { action: "Close", path: "close", result: { status: "closed" as const } },
  ])("refreshes the pages, the space and the editor after $action", async ({ action, path, result }) => {
    routeFetch({
      "GET /api/v1/handbook/change-sets/12": { body: changeSet() },
      [`POST /api/v1/handbook/change-sets/12/${path}`]: { body: changeSet(result) },
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    // What other screens cached before: the page view, the space with its tree, the editor of this change set.
    const cached = [
      ["handbook", "page-by-path", "it", "network/vpn"],
      ["handbook", "page", PAGE_ID],
      ["handbook", "space", "it"],
      ["handbook", "space", "it", "tree"],
      ["handbook", "change-set", 12],
      ["handbook", "change-set", 12, "page", PAGE_ID],
    ];
    for (const key of cached) client.setQueryData(key, { cached: true });
    const user = userEvent.setup();
    renderPage(client);
    await user.click(await screen.findByRole("button", { name: action }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: action }));
    await waitFor(() =>
      expect(
        cached.filter((key) => !client.getQueryState(key)?.isInvalidated).map((key) => key.join("/")),
      ).toEqual([]),
    );
  });

  it("keeps a comment being written when reading the change set again fails", async () => {
    const answers = { "GET /api/v1/handbook/change-sets/12": { status: 200, body: changeSet() as unknown } };
    routeFetch(answers);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    await userEvent.type(await screen.findByRole("textbox", { name: "Comment" }), "Please check");
    answers["GET /api/v1/handbook/change-sets/12"] = { status: 502, body: null };
    await act(() => client.refetchQueries());
    const failed = () =>
      client.getQueryCache().findAll({ predicate: ({ state }) => state.status === "error" });
    await waitFor(() => expect(failed()).not.toHaveLength(0));
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Please check");
  });

  describe("when the changes are updated during the review", () => {
    const OTHER_ID = "0b5a3e5e-3c1f-4d8e-9f3a-333333333333";
    const DETAIL = "GET /api/v1/handbook/change-sets/12";
    const vpn = changeSet().items[0]!;
    const wifi = { ...vpn, pageId: OTHER_ID, path: "network/wifi", title: "Wifi" };
    /** The change set with these versions of its two pages. */
    const at = (vpnVersion: string, wifiVersion: string, overrides: Partial<ChangeSet> = {}) =>
      changeSet({
        items: [
          { ...vpn, version: vpnVersion },
          { ...wifi, version: wifiVersion },
        ],
        itemsVersion: `${vpnVersion} ${wifiVersion}`,
        ...overrides,
      });
    const reply = (body: unknown) => ({ status: 200, body });
    const notice = () =>
      screen.queryByText("The changes were updated")?.closest<HTMLElement>("[role=alert]") ?? null;

    async function review(first: ChangeSet, routes: Parameters<typeof routeFetch>[0] = {}) {
      const answers: Parameters<typeof routeFetch>[0] = { [DETAIL]: reply(first), ...routes };
      const fetch = routeFetch(answers);
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 15_000 }, mutations: { retry: false } },
      });
      renderPage(client);
      const merge = await screen.findByRole("button", { name: "Merge" });
      return { answers, client, fetch, merge, user: userEvent.setup() };
    }
    const readAgain = (client: QueryClient) =>
      act(async () => {
        await client.refetchQueries({ queryKey: ["handbook", "change-sets", "detail", 12], exact: true });
        // The page hears of the answer a moment later.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

    it("asks for another look before it merges, and then sends the new version", async () => {
      const { answers, client, fetch, merge, user } = await review(at("v1", "w1"), {
        "POST /api/v1/handbook/change-sets/12/merge": reply(at("v2", "w1", { status: "merged" })),
      });
      expect(notice()).not.toBeInTheDocument();

      answers[DETAIL] = reply(at("v2", "w1"));
      await readAgain(client);
      expect(notice()).toHaveTextContent("VPN");
      expect(notice()).not.toHaveTextContent("Wifi");
      expect(merge).toBeDisabled();

      await user.click(screen.getByRole("button", { name: "I looked at them again" }));
      expect(notice()).not.toBeInTheDocument();
      await user.click(merge);
      await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Merge" }));
      expect(fetch).toHaveBeenCalledWith(
        "/api/v1/handbook/change-sets/12/merge",
        expect.objectContaining({ body: JSON.stringify({ itemsVersion: "v2 w1" }) }),
      );
    });

    it("closes the question whether to merge, and names pages that came or went", async () => {
      const { answers, client, merge, user } = await review(at("v1", "w1", { items: [wifi] }));
      await user.click(merge);
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      answers[DETAIL] = reply(at("v1", "w1", { items: [vpn] }));
      await readAgain(client);
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(notice()).toHaveTextContent("VPN");
      expect(notice()).toHaveTextContent("Wifi");
    });

    it("shows an open page's changes as they are now", async () => {
      const PAGE = `GET /api/v1/handbook/change-sets/12/pages/${PAGE_ID}`;
      const proposed = (text: string) =>
        reply({ item: vpn, base: "Old text\n", live: "Old text\n", proposed: text });
      const { answers, client, user } = await review(at("v1", "w1"), { [PAGE]: proposed("First text\n") });
      await user.click(screen.getByRole("button", { name: "Show changes: VPN" }));
      await waitFor(() => expect(document.body).toHaveTextContent("First text"));
      answers[PAGE] = proposed("Second text\n");
      answers[DETAIL] = reply(at("v2", "w1"));
      await readAgain(client);
      await waitFor(() => expect(document.body).toHaveTextContent("Second text"));
    });

    it("does not ask after the person's own action, only for what others changed", async () => {
      const conflicting = at("v1", "w1");
      conflicting.items[0]!.conflict = true;
      const updated = at("v2", "w1");
      const { answers, client, merge, user } = await review(conflicting, {
        [`POST /api/v1/handbook/change-sets/12/pages/${PAGE_ID}/rebase`]: reply(updated),
      });
      answers[DETAIL] = reply(updated);
      await user.click(screen.getByRole("button", { name: "Update from live" }));
      // Read again after the action.
      await waitFor(() => expect(screen.queryByText("Update from live")).not.toBeInTheDocument());
      expect(client.isFetching()).toBe(0);
      expect(notice()).not.toBeInTheDocument();
      expect(merge).toBeEnabled();

      // Someone else changes Wifi while this person undoes VPN.
      const undone = at("v2", "w2", { items: [{ ...wifi, version: "w2" }] });
      answers[`DELETE /api/v1/handbook/change-sets/12/pages/${PAGE_ID}`] = reply(undone);
      answers[DETAIL] = reply(undone);
      await user.click(screen.getAllByRole("button", { name: "Undo this change" })[0]!);
      await user.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Undo this change" }),
      );
      await waitFor(() => expect(notice()).toHaveTextContent("Wifi"));
      expect(notice()).not.toHaveTextContent("VPN");
      expect(merge).toBeDisabled();
    });

    it("tells only who may merge", async () => {
      const permissions = { ...changeSet().permissions, merge: false };
      routeFetch({ [DETAIL]: reply(at("v1", "w1", { permissions })) });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      renderPage(client);
      await screen.findByRole("button", { name: "Show changes: VPN" });
      routeFetch({ [DETAIL]: reply(at("v2", "w1", { permissions })) });
      await readAgain(client);
      expect(notice()).not.toBeInTheDocument();
    });
  });

  it("says when a change set does not exist", async () => {
    routeFetch({
      "GET /api/v1/handbook/change-sets/12": {
        status: 404,
        body: { error: { code: "not_found", message: "Not found" } },
      },
    });
    renderPage();
    expect(await screen.findByText("No such change set")).toBeInTheDocument();
  });
});
