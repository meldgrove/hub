import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startOver } from "@/lib/auth-client";
import { later, me, openApp, returnToTab, startServer } from "@/test-app";
import { changeSet, page, PAGE_ID, space } from "@/modules/handbook/test-data";

vi.mock("@/lib/auth-client", () => ({ startOver: vi.fn() }));
vi.mock("@/modules/handbook/editor/rich-text/rich-text-editor", () => ({
  RichTextEditor: (props: { label: string; value: string; onChange: (value: string) => void }) => (
    <textarea
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

const LOG = "4b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";
const log = {
  id: LOG,
  title: "Budget review",
  startsAt: "2026-12-10T09:00:00.000Z",
  endsAt: "2026-12-10T10:00:00.000Z",
  notes: "",
  transcript: "",
  transcriptUpdatedAt: null,
  fromCalendar: false,
  attendees: [],
  decisions: [],
  tasks: [],
  drafts: [],
  writtenBy: null,
  createdAt: "2026-12-10T10:05:00.000Z",
  updatedAt: "2026-12-10T10:06:00.000Z",
  canEdit: true,
  canDelete: false,
  canSuggest: false,
  previous: null,
  history: [],
};

beforeEach(() => {
  localStorage.clear();
  vi.mocked(startOver).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const cover = () => screen.queryByRole("dialog", { name: "Your session ended" });
const notes = () => screen.getByRole("textbox", { name: "Notes" });

/** A meeting's notes being written; `server.failing = 401` ends the session. */
async function writeNotes(typed = "An hour of work") {
  const saved = vi.fn();
  const server = startServer({
    [`GET /meetings/logs/${LOG}`]: () => ({ body: log }),
    [`PUT /meetings/logs/${LOG}`]: (body) => {
      saved(body);
      return { body: { changed: true } };
    },
  });
  const app = openApp(`/meetings/${LOG}`);
  await screen.findByRole("textbox", { name: "Notes" });
  if (typed) fireEvent.change(notes(), { target: { value: typed } });
  return { server, saved, ...app };
}

describe("when the session ends", () => {
  it("shows the sign-in page when nothing is unsaved", async () => {
    const { server, client, router } = await writeNotes("");
    server.failing = 401;
    await returnToTab(client);
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
    expect(cover()).not.toBeInTheDocument();
    expect(client.getQueryData(["meetings", "log", LOG])).toBeUndefined();
  });

  it("covers a page with unsaved text until the same person is signed in again", async () => {
    const { server, saved, client, router } = await writeNotes();
    later(16_000);
    server.failing = 401;
    await returnToTab(client);
    const dialog = cover()!;
    expect(dialog).toHaveProperty("open", true);
    const signIn = within(dialog).getByRole("link", { name: "Sign in in a new tab" });
    expect(signIn).toHaveAttribute("href", "/sign-in");
    expect(signIn).toHaveAttribute("target", "_blank");
    expect(router.state.location.pathname).toBe(`/meetings/${LOG}`);

    // The page below does not react to its shortcuts, e.g. the search.
    fireEvent.keyDown(signIn, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    // Back in the tab before signing in: still covered.
    await returnToTab(client);
    expect(cover()).toBeInTheDocument();

    server.failing = null;
    await returnToTab(client);
    await waitFor(() => expect(cover()).not.toBeInTheDocument());
    expect(notes()).toHaveValue("An hour of work");
    await waitFor(() => expect(client.getQueryState(["meetings", "log", LOG])?.status).toBe("success"));
    await userEvent.click(screen.getByRole("button", { name: "Save notes" }));
    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith(expect.objectContaining({ notes: "An hour of work" })),
    );
    expect(startOver).not.toHaveBeenCalled();
  });

  it("covers the page also when a save finds out", async () => {
    const { server } = await writeNotes();
    server.failing = 401;
    await userEvent.click(screen.getByRole("button", { name: "Save notes" }));
    await waitFor(() => expect(cover()).toBeInTheDocument());
    expect(notes()).toHaveValue("An hour of work");
  });

  it("covers the page editor when its own requests find out", async () => {
    const server = startServer({
      "GET /handbook/spaces/it": () => ({ body: space }),
      [`GET /handbook/pages/${PAGE_ID}`]: () => ({ body: page }),
      [`POST /handbook/pages/${PAGE_ID}/lock`]: () => ({ body: { token: "token", renewSeconds: 30 } }),
    });
    openApp(`/handbook/pages/${PAGE_ID}/edit`);
    fireEvent.change(await screen.findByLabelText("Page text"), { target: { value: "An hour of work" } });
    server.failing = 401;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save page" }));
    await waitFor(() => expect(cover()).toBeInTheDocument());
    expect(screen.getByLabelText("Page text")).toHaveValue("An hour of work");
  });

  const owned = { ...space, abilities: { ...space.abilities, manage: true } };
  it.each([
    { text: "a comment on a change set", path: "/handbook/changes/12", field: "Comment" },
    {
      text: "a request for changes",
      path: "/handbook/changes/12",
      open: "Request changes",
      field: "Comment",
    },
    {
      text: "a change set's description",
      path: "/handbook/changes/12",
      open: "Edit title and description",
      field: "Description",
    },
    { text: "a new tag of the Logbook", path: "/admin/logbook", open: "New tag", field: "Name" },
    { text: "a space's description", path: "/handbook/it/-/settings", field: "Description" },
    { text: "a space's property", path: "/handbook/it/-/settings", open: "Add property", field: "Label" },
  ])("keeps $text", async ({ path, open, field }) => {
    const server = startServer({
      "GET /me": () => ({ body: { ...me, role: "admin" } }),
      "GET /handbook/change-sets/12": () => ({ body: changeSet }),
      "GET /logbook/admin/tags": () => ({ body: { items: [] } }),
      "GET /handbook/spaces/it": () => ({ body: owned }),
      "GET /handbook/spaces/it/members": () => ({ body: { items: [] } }),
    });
    const { client } = openApp(path);
    if (open) await userEvent.click(await screen.findByRole("button", { name: open }));
    const form = open && path.includes("changes") ? within(await screen.findByRole("dialog")) : screen;
    const input = await form.findByLabelText(field);
    fireEvent.change(input, { target: { value: "An hour of work" } });
    later(61_000);
    server.failing = 401;
    await returnToTab(client);
    expect(cover()).toBeInTheDocument();
    server.failing = null;
    await returnToTab(client);
    await waitFor(() => expect(cover()).not.toBeInTheDocument());
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue("An hour of work");
  });

  it("asks whether to leave only once the person is back", async () => {
    const { server, client, router } = await writeNotes();
    server.failing = 401;
    await returnToTab(client);
    act(() => void router.navigate({ to: "/tasks" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(cover()).toBeInTheDocument();
    server.failing = null;
    await returnToTab(client);
    expect(await screen.findByRole("alertdialog", { name: "Leave without saving?" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/meetings/${LOG}`);
  });

  it("notices a sign-in in another window by itself", async () => {
    const { server, client } = await writeNotes();
    server.failing = 401;
    await returnToTab(client);
    expect(cover()).toBeInTheDocument();
    server.failing = null;
    await waitFor(() => expect(cover()).not.toBeInTheDocument(), { timeout: 7_000 });
    expect(notes()).toHaveValue("An hour of work");
  }, 10_000);

  it("starts over when somebody else signs in, and sends nothing in their name", async () => {
    const draft = vi.fn(() => ({ body: {} }));
    const server = startServer({
      "GET /handbook/spaces/it": () => ({ body: space }),
      [`GET /handbook/pages/${PAGE_ID}`]: () => ({ body: page }),
      [`POST /handbook/pages/${PAGE_ID}/lock`]: () => ({ body: { token: "token", renewSeconds: 30 } }),
      [`PUT /handbook/pages/${PAGE_ID}/draft`]: draft,
    });
    const { client } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    fireEvent.change(await screen.findByLabelText("Page text"), { target: { value: "Kim's text.\n" } });
    server.failing = 401;
    later(61_000);
    await returnToTab(client);
    expect(cover()).toBeInTheDocument();

    server.failing = null;
    server.routes["GET /me"] = () => ({ body: { ...me, id: "8d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a11" } });
    const sent = server.requests.length;
    await returnToTab(client);
    await waitFor(() => expect(startOver).toHaveBeenCalledTimes(1));
    // The page goes: the editor would store the text as a draft now, and nothing may ask to stay.
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(draft).not.toHaveBeenCalled();
    expect(server.requests.slice(sent).map((request) => request.path)).toEqual(["/me"]);
    expect(client.getQueryData(["handbook", "page", PAGE_ID])).toBeUndefined();
    expect(cover()).toBeInTheDocument();
  });

  it("drops the text when somebody else signed in before the page noticed the end", async () => {
    const { server, saved, client } = await writeNotes();
    server.routes["GET /me"] = () => ({ body: { ...me, id: "8d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a11" } });
    later(61_000);
    await returnToTab(client);
    await waitFor(() => expect(notes()).toHaveValue(""));

    // Their session is the one that ends now: there is no text to cover.
    server.failing = 401;
    later(122_000);
    await returnToTab(client);
    expect(cover()).not.toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
  });

  it("starts over when the person gives the text up", async () => {
    const { server, client } = await writeNotes();
    server.failing = 401;
    await returnToTab(client);
    await userEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect(startOver).toHaveBeenCalledTimes(1);
  });
});
