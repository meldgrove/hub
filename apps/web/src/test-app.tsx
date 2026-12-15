import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider, type RouterHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { vi } from "vitest";
import type { Me } from "@hub/shared/api/users";
import { watchSession } from "@/app/session-ended";
import { queryClient } from "@/lib/query";
import { ThemeProvider } from "@/lib/theme";
import { createAppRouter } from "@/router";

/** The whole web app against a small server in the test, for what happens across its parts. */

export const me: Me = {
  id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10",
  email: "kim@example.org",
  name: "Kim Example",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "Europe/Berlin",
  teams: [],
  modules: ["handbook", "logbook", "meetings"],
};

type Answer = { status?: number; body?: unknown };
type Handler = (body: unknown) => Answer | Promise<Answer>;

/** Answers by method and path below `/api/v1`. While `failing` is set, every request gets that status. */
export function startServer(routes: Record<string, Handler>) {
  const all: Record<string, Handler> = {
    "GET /me": () => ({ body: me }),
    "GET /auth-config": () => ({ body: { appName: "Hub" } }),
    "GET /switcher": () => ({ body: { applications: [] } }),
    "GET /connections": () => ({ body: { items: [], crm: null } }),
    ...routes,
  };
  const server = {
    routes: all,
    failing: null as number | null,
    requests: [] as { method: string; path: string; body: unknown }[],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = url.split("?")[0]!.replace("/api/v1", "");
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      server.requests.push({ method, path, body });
      const error = (code: string) => ({ error: { code, message: `${method} ${path}: ${code}` } });
      const answer = server.failing
        ? { status: server.failing, body: error(server.failing === 401 ? "unauthorized" : "unavailable") }
        : ((await all[`${method} ${path}`]?.(body)) ?? { status: 404, body: error("not_found") });
      return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return server;
}

/** Opens the app at a path, with its own query defaults but without waiting between retries. */
export function openApp(
  path: string,
  history: RouterHistory = createMemoryHistory({ initialEntries: [path] }),
) {
  const { queries, mutations } = queryClient.getDefaultOptions();
  const client = new QueryClient({
    defaultOptions: { queries: { ...queries, retryDelay: 1 }, mutations },
  });
  const router = createAppRouter({
    history,
    queryClient: client,
  });
  watchSession(client, router);
  // jsdom has no scrolling; the router restores positions.
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { client, router };
}

/** Moves the clock forward, so that cached answers are old. */
export function later(milliseconds: number) {
  const now = Date.now() + milliseconds;
  vi.spyOn(Date, "now").mockImplementation(() => now);
}

/** The person comes back to the tab: old data is read again. Resolves when no query is running. */
export async function returnToTab(client: QueryClient) {
  await act(async () => {
    window.dispatchEvent(new Event("visibilitychange"));
    // The queries start a moment after the event.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await vi.waitFor(() => {
      if (client.isFetching() > 0) throw new Error("still reading");
    });
  });
}

/** Clicks a link and answers the question whether to leave without saving; fails when it does not appear. */
export async function leaveBy(link: HTMLElement, answer: "Leave" | "Cancel") {
  act(() => link.click());
  const question = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
  act(() => within(question).getByRole("button", { name: answer }).click());
  await waitFor(() => {
    if (screen.queryByRole("alertdialog")) throw new Error("the question is still there");
  });
}
