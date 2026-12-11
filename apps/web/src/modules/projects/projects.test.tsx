import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryEvent, TaskList, TaskSummary } from "@hub/shared/api/projects";
import { stubFetch } from "@/test-utils";
import { MyProjectTasks } from "./my-tasks";
import { HistoryList, today } from "./parts";

/** Renders inside a memory router, for components with links. */
function renderWithRouter(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree: createRootRoute({ component: () => ui }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

// The router restores the scroll position, which jsdom doesn't implement.
beforeEach(() => vi.spyOn(window, "scrollTo").mockImplementation(() => undefined));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const task = (overrides: Partial<TaskSummary>): TaskSummary => ({
  id: "0b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
  number: 12,
  title: "Order desks",
  status: "todo",
  priority: "normal",
  assignee: { id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10", name: "Kim Example" },
  dueDate: null,
  project: { number: 3, name: "New office" },
  archived: false,
  comments: 0,
  updatedAt: "2026-12-10T09:00:00.000Z",
  ...overrides,
});

describe("MyProjectTasks", () => {
  it("lists the person's open tasks with their project, and marks overdue ones", async () => {
    const body: TaskList = {
      items: [
        task({ dueDate: "2026-01-05", priority: "high", comments: 2 }),
        task({
          id: "1b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
          number: 13,
          title: "Book movers",
          status: "blocked",
        }),
      ],
    };
    stubFetch({ body });
    renderWithRouter(<MyProjectTasks />);
    expect(await screen.findByRole("link", { name: /Order desks/ })).toHaveAttribute(
      "href",
      "/projects/tasks/T-12",
    );
    expect(screen.getByText(/overdue since 5 Jan 2026/)).toBeInTheDocument();
    expect(screen.getByText("High priority")).toBeInTheDocument();
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(screen.getAllByText("New office")).toHaveLength(2);
  });

  it("says when nothing is assigned", async () => {
    stubFetch({ body: { items: [] } });
    renderWithRouter(<MyProjectTasks />);
    expect(await screen.findByText("No open tasks for you")).toBeInTheDocument();
  });
});

const event = (overrides: Partial<HistoryEvent>): HistoryEvent => ({
  id: "2b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
  at: new Date().toISOString(),
  actor: { id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10", name: "Kim Example" },
  app: null,
  action: "task.updated",
  task: { number: 12, title: "Order desks" },
  changes: [],
  isUndo: false,
  undone: false,
  canUndo: false,
  ...overrides,
});

describe("HistoryList", () => {
  it("shows changes by AI for their person, and undoes one", async () => {
    const fetch = stubFetch({ body: { ok: true } });
    renderWithRouter(
      <HistoryList
        events={[
          event({
            app: "Claude",
            canUndo: true,
            changes: [{ field: "status", from: "todo", to: "in_progress" }],
          }),
          event({ id: "3b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", action: "task.created", undone: true }),
        ]}
      />,
    );
    expect(await screen.findByText("AI for Kim Example, via Claude")).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) => element?.tagName === "LI" && element.textContent === "Status: To do → In progress",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Undone")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Undo" });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]!);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("/api/v1/projects/changes/2b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e/undo");
    expect(init?.method).toBe("POST");
  });
});

describe("today", () => {
  it("is the local calendar date", () => {
    expect(today(new Date(2026, 11, 11, 23, 30))).toBe("2026-12-11");
  });
});
