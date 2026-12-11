import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryEvent, ProjectDetail, TaskList, TaskSummary } from "@hub/shared/api/projects";
import type { Me } from "@hub/shared/api/users";
import { meQuery } from "@/hooks/use-me";
import { stubFetch } from "@/test-utils";
import { TaskBoard } from "./board";
import { MyProjectTasks } from "./my-tasks";
import { HistoryList, today } from "./parts";
import { TaskDialog } from "./task-dialog";

/** Renders inside a memory router, for components with links; `me` is the signed-in person. */
function renderWithRouter(ui: ReactNode, me?: Me) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (me) client.setQueryData(meQuery.queryKey, me);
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

  it("shows a task without a project as in the inbox", async () => {
    stubFetch({ body: { items: [task({ project: null })] } satisfies TaskList });
    renderWithRouter(<MyProjectTasks />);
    expect(await screen.findByText("Inbox")).toBeInTheDocument();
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

const KIM = "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10";
const me = (id: string): Me => ({
  id,
  email: "kim@example.org",
  name: "Kim Example",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "Europe/Berlin",
  teams: [],
  modules: ["projects"],
});
const project = (canEdit: boolean): ProjectDetail => ({
  id: "4b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
  number: 3,
  name: "New office",
  goal: "",
  status: "active",
  owner: { id: "5b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", name: "Ola Owner" },
  team: null,
  startDate: null,
  deadline: null,
  openTasks: 2,
  doneTasks: 0,
  updatedAt: "2026-12-10T09:00:00.000Z",
  instructions: "",
  links: [],
  members: [],
  createdAt: "2026-12-10T09:00:00.000Z",
  canEdit,
});
const boardTasks: TaskList = {
  items: [
    task({ title: "Order desks", priority: "high" }),
    task({
      id: "1b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      number: 13,
      title: "Book movers",
      status: "blocked",
      assignee: { id: "6b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", name: "Sam Example" },
    }),
  ],
};
const column = (name: string) => screen.getByRole("region", { name });
const card = (title: string) => screen.getByRole("link", { name: new RegExp(title) }).closest("li")!;
const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: "", dropEffect: "" });

describe("TaskBoard", () => {
  it("shows a column per status; the assignee drags their own task to another one", async () => {
    const moved: TaskList = {
      items: boardTasks.items.map((item) => (item.number === 12 ? { ...item, status: "in_progress" } : item)),
    };
    const fetch = stubFetch({ body: boardTasks }, { body: { changed: true } }, { body: moved });
    renderWithRouter(<TaskBoard project={project(false)} />, me(KIM));
    expect(await screen.findByRole("region", { name: "To do" })).toBeInTheDocument();
    expect(within(column("To do")).getByRole("link", { name: /Order desks/ })).toBeInTheDocument();
    expect(within(column("Blocked")).getByRole("link", { name: /Book movers/ })).toBeInTheDocument();
    expect(within(column("Done")).getByText("No tasks")).toBeInTheDocument();
    // Kim may move her own task, not Sam's: the project is not hers.
    expect(card("Order desks")).toHaveAttribute("draggable", "true");
    expect(card("Book movers")).toHaveAttribute("draggable", "false");
    expect(screen.queryByRole("button", { name: "Move T-13" })).not.toBeInTheDocument();

    const transfer = dataTransfer();
    fireEvent.dragStart(card("Order desks"), { dataTransfer: transfer });
    fireEvent.dragOver(column("In progress"), { dataTransfer: transfer });
    fireEvent.drop(column("In progress"), { dataTransfer: transfer });
    expect(
      await within(column("In progress")).findByRole("link", { name: /Order desks/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe("/api/v1/projects/tasks/T-12");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ status: "in_progress" });
  });

  it("moves a card with its menu, and puts it back when the Hub refuses", async () => {
    const fetch = stubFetch(
      { body: boardTasks },
      { status: 403, body: { error: { code: "forbidden", message: "Not yours" } } },
      { body: boardTasks },
    );
    renderWithRouter(<TaskBoard project={project(true)} />, me("9b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e"));
    await userEvent.click(await screen.findByRole("button", { name: "Move T-13" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Done" }));
    expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual({ status: "done" });
    await waitFor(() =>
      expect(within(column("Blocked")).getByRole("link", { name: /Book movers/ })).toBeInTheDocument(),
    );
    expect(within(column("Done")).getByText("No tasks")).toBeInTheDocument();
  });

  it("keeps a later move when an earlier one fails", async () => {
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const afterB: TaskList = {
      items: boardTasks.items.map((item) =>
        item.number === 13 ? { ...item, status: "done", comments: 5 } : item,
      ),
    };
    let refuseA = () => undefined as void;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH" && url.endsWith("/T-12")) {
        await new Promise<void>((resolve) => (refuseA = resolve));
        return json(403, { error: { code: "forbidden", message: "Not yours" } });
      }
      if (init?.method === "PATCH") return json(200, { changed: true });
      const movedB = fetch.mock.calls.some(([to, sent]) => sent?.method === "PATCH" && to.endsWith("/T-13"));
      return json(200, movedB ? afterB : boardTasks);
    });
    vi.stubGlobal("fetch", fetch);
    const refused = vi.spyOn(toast, "error");
    renderWithRouter(<TaskBoard project={project(true)} />, me(KIM));
    // A (T-12 to In progress) waits for the Hub; B (T-13 to Done) succeeds; then A is refused.
    await userEvent.click(await screen.findByRole("button", { name: "Move T-12" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "In progress" }));
    await userEvent.click(screen.getByRole("button", { name: "Move T-13" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Done" }));
    // B's reload has come back (its task now has 5 comments) before A is refused.
    expect(await within(column("Done")).findByTitle("5 comments")).toBeInTheDocument();
    refuseA();
    await waitFor(() => expect(refused).toHaveBeenCalledWith("Not yours"));
    expect(within(column("To do")).getByRole("link", { name: /Order desks/ })).toBeInTheDocument();
    expect(within(column("Done")).getByRole("link", { name: /Book movers/ })).toBeInTheDocument();
  });
});

describe("TaskDialog", () => {
  it("assigns a new task to the person who adds it", async () => {
    const options = {
      people: [
        { id: KIM, name: "Kim Example" },
        { id: "6b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", name: "Sam Example" },
      ],
      teams: [],
    };
    const fetch = stubFetch(
      { body: options },
      { body: { id: "0b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", number: 14 } },
      { body: options },
    );
    renderWithRouter(
      <TaskDialog projectRef="P-3" trigger={<button type="button">New task</button>} />,
      me(KIM),
    );
    await userEvent.click(await screen.findByRole("button", { name: "New task" }));
    const assignee = await screen.findByRole("combobox", { name: "Assignee" });
    await waitFor(() => expect(assignee).toHaveTextContent("Kim Example"));
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Order chairs");
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    await waitFor(() => expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const [url, init] = fetch.mock.calls.find(([, sent]) => sent?.method === "POST")!;
    expect(url).toBe("/api/v1/projects/P-3/tasks");
    expect(JSON.parse(String(init?.body))).toMatchObject({ title: "Order chairs", assigneeId: KIM });
  });
  it("adds a task without a project to the inbox", async () => {
    const options = { people: [{ id: KIM, name: "Kim Example" }], teams: [] };
    const fetch = stubFetch(
      { body: options },
      { body: { id: "0b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e", number: 15 } },
      { body: options },
    );
    renderWithRouter(<TaskDialog trigger={<button type="button">New task</button>} />, me(KIM));
    await userEvent.click(await screen.findByRole("button", { name: "New task" }));
    expect(
      screen.getByText("A task without a project: only you and its assignee see it."),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Call the landlord");
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    await waitFor(() => expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    const [url] = fetch.mock.calls.find(([, sent]) => sent?.method === "POST")!;
    expect(url).toBe("/api/v1/projects/inbox");
  });
});
