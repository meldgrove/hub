import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeSetItem } from "@hub/shared/api/handbook/changes";
import { later, leaveBy, openApp, returnToTab, startServer } from "@/test-app";
import { changeSet, item, page, PAGE_ID, space } from "../test-data";

// Plain text areas instead of the real editors, which need a browser's layout.
const Plain = vi.hoisted(
  () =>
    function Plain(props: {
      label: string;
      value: string;
      onChange: (value: string) => void;
      readOnly?: boolean;
    }) {
      return (
        <textarea
          aria-label={props.label}
          value={props.value}
          readOnly={props.readOnly}
          onChange={(event) => props.onChange(event.target.value)}
        />
      );
    },
);
vi.mock("../editor/rich-text/rich-text-editor", () => ({ RichTextEditor: Plain }));
vi.mock("../editor/markdown-editor", () => ({ MarkdownEditor: Plain }));

const text = () => screen.findByLabelText<HTMLTextAreaElement>("Page text");
const type = async (value: string) => fireEvent.change(await text(), { target: { value } });

/** The editor of a live page: the server keeps its draft. */
function liveServer() {
  const server = startServer({
    "GET /handbook/spaces/it": () => ({ body: space }),
    [`GET /handbook/pages/${PAGE_ID}`]: () => ({
      body: {
        ...page,
        draft: draft.markdown && { updatedAt: new Date().toISOString(), baseRevision: page.revision },
      },
    }),
    [`POST /handbook/pages/${PAGE_ID}/lock`]: () => ({ body: { token: "token", renewSeconds: 30 } }),
    [`DELETE /handbook/pages/${PAGE_ID}/lock`]: () => ({ status: 204 }),
    [`PUT /handbook/pages/${PAGE_ID}/draft`]: (body) => {
      draft.markdown = (body as { markdown: string }).markdown;
      return { body: {} };
    },
    [`DELETE /handbook/pages/${PAGE_ID}/draft`]: () => {
      draft.markdown = null;
      return { status: 204 };
    },
  });
  const draft = { markdown: null as string | null };
  return { server, draft };
}

/** Someone else took the page: the save is refused, and the person suggests their text instead. */
async function suggestAfterLosingTheLock(server: ReturnType<typeof startServer>) {
  server.routes[`PUT /handbook/pages/${PAGE_ID}`] = () => ({
    status: 423,
    body: {
      error: { code: "page_locked", message: "Ed Editor is editing this page." },
      lock: { user: { id: null, name: "Ed Editor", email: null }, since: page.updatedAt, mine: false },
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(await screen.findByRole("button", { name: "Save page" }));
  fireEvent.click(await screen.findByRole("button", { name: "Save as suggestion" }));
  return screen.findByRole("dialog", { name: "Suggest this change" });
}

const file = (body: string) => `---\ntitle: VPN\n---\n\n${body}\n`;

/**
 * The editor of a page in change set 12. `proposed` is the page there, null when it is not in it;
 * `deletedBy` names who deletes it there. Saves need the version they started from, as on the server.
 */
function changeSetServer(proposed: string | null) {
  const suggestion = { proposed, deletedBy: null as string | null, others: [] as ChangeSetItem[] };
  const version = () =>
    suggestion.deletedBy ? "deleted" : suggestion.proposed && `text:${suggestion.proposed.length}`;
  const detail = () => {
    const own = suggestion.proposed === null ? [] : [{ ...item, version: version() }];
    return { ...changeSet, items: [...own, ...suggestion.others] };
  };
  const server = startServer({
    "GET /handbook/spaces/it": () => ({ body: space }),
    "GET /handbook/change-sets/12": () => ({ body: detail() }),
    [`GET /handbook/pages/${PAGE_ID}`]: () => ({ body: page }),
    [`GET /handbook/change-sets/12/pages/${PAGE_ID}`]: () =>
      suggestion.proposed === null
        ? { status: 404, body: { error: { code: "not_found", message: "Not in this change set" } } }
        : {
            body: {
              item: { ...item, version: version() },
              base: page.markdown,
              live: page.markdown,
              proposed: suggestion.proposed,
            },
          },
    "PUT /handbook/change-sets/12/pages": (body) => {
      const sent = body as { markdown: string; itemVersion?: string | null };
      if (sent.itemVersion !== undefined && sent.itemVersion !== version()) {
        const current = {
          version: version(),
          action: suggestion.deletedBy ? "delete" : suggestion.proposed && "update",
          baseRevision: 3,
          markdown: suggestion.deletedBy ? null : (suggestion.proposed ?? page.markdown),
          updatedBy: { id: null, name: suggestion.deletedBy ?? "Ed Editor", email: null },
        };
        return { status: 409, body: { error: { code: "item_changed", message: "Changed" }, current } };
      }
      Object.assign(suggestion, { proposed: sent.markdown, deletedBy: null });
      return { body: detail() };
    },
  });
  return { server, suggestion };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the page editor", () => {
  it("keeps the text when reading the page's data again fails", async () => {
    const { server } = liveServer();
    const { client } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    await type("An hour of work.\n");

    later(31_000);
    server.failing = 502;
    await returnToTab(client);
    expect(client.getQueryState(["handbook", "space", "it"])?.status).toBe("error");
    expect(await text()).toHaveValue("An hour of work.\n");

    server.failing = null;
    await returnToTab(client);
    expect(await text()).toHaveValue("An hour of work.\n");
  });

  it("opens only with the page as it is now, also after a failed read, so a draft is offered", async () => {
    const { server, draft } = liveServer();
    const { client, router } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    await text();
    await act(() => router.navigate({ to: "/handbook" }));
    expect(screen.queryByLabelText("Page text")).not.toBeInTheDocument();
    // Written in another tab; the copy of the page kept here does not know it.
    draft.markdown = "---\ntitle: VPN\n---\n\nAn hour of work.\n";

    later(1_000);
    server.failing = 502;
    await act(() => router.navigate({ to: "/handbook/pages/$id/edit", params: { id: PAGE_ID } }));
    expect(await screen.findByText(/unavailable/)).toBeInTheDocument();
    // Typing here would replace the draft with the old text.
    expect(screen.queryByLabelText("Page text")).not.toBeInTheDocument();

    server.failing = null;
    await returnToTab(client);
    expect(await screen.findByRole("button", { name: "Restore them" })).toBeInTheDocument();
    expect(await text()).toHaveAttribute("readonly");
  });
});

describe("leaving the page editor", () => {
  it("keeps the text as a draft of the page", async () => {
    const { draft } = liveServer();
    const { router } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    await type("An hour of work.\n");
    const back = screen.getByRole("link", { name: "Back to the page" });
    await leaveBy(back, "Cancel");
    expect(await text()).toHaveValue("An hour of work.\n");
    act(() => back.click());
    expect(await screen.findByText(/^Your text stays as a draft of this page/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/handbook/it/vpn"));
    expect(draft.markdown).toBe(file("An hour of work."));
  });

  it("stays when the draft cannot be stored", async () => {
    const { server } = liveServer();
    const { router } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    await type("An hour of work.\n");
    server.failing = 502;
    act(() => screen.getByRole("link", { name: "Back to the page" }).click());
    fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
    expect(await screen.findByText(/^Your text couldn't be kept as a draft/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/handbook/pages/${PAGE_ID}/edit`);
    expect(await text()).toHaveValue("An hour of work.\n");
  });

  it("keeps the text as a draft also once the person suggests it because they lost the lock", async () => {
    const { server, draft } = liveServer();
    const { router } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    await type("An hour of work.\n");
    const question = await suggestAfterLosingTheLock(server);
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    act(() => screen.getByRole("link", { name: "Back to the page" }).click());
    expect(await screen.findByText(/^Your text stays as a draft of this page/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/handbook/it/vpn"));
    expect(draft.markdown).toBe(file("An hour of work."));
  });

  it("keeps no draft of a text that is in a change set", async () => {
    const { server, draft } = liveServer();
    Object.assign(server.routes, {
      "POST /handbook/change-sets": () => ({ body: { ...changeSet, items: [] } }),
      "PUT /handbook/change-sets/12/pages": () => ({ body: changeSet }),
      "POST /handbook/change-sets/12/submit": () => ({ body: changeSet }),
      "GET /handbook/change-sets/12": () => ({ body: changeSet }),
    });
    const { router } = openApp(`/handbook/pages/${PAGE_ID}/edit`);
    await type("An hour of work.\n");
    // As the autosave does after a while.
    draft.markdown = file("An hour of work.");
    const question = await suggestAfterLosingTheLock(server);
    fireEvent.change(within(question).getByLabelText("Title"), { target: { value: "Update VPN" } });
    fireEvent.click(within(question).getByRole("button", { name: "Send for review" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/handbook/changes/12"));
    expect(draft.markdown).toBeNull();
  });

  it("says that a suggestion is not saved anywhere", async () => {
    changeSetServer(file("One."));
    openApp(`/handbook/pages/${PAGE_ID}/edit?changeSet=12`);
    await type("One, by me.\n");
    act(() => screen.getByRole("link", { name: "Back to the page" }).click());
    expect(await screen.findByText("Your changes are not saved anywhere.")).toBeInTheDocument();
  });
});

describe("the page editor in a change set", () => {
  it("keeps a first edit of a page when the data is read again, also when that fails", async () => {
    const { server } = changeSetServer(null);
    const { client } = openApp(`/handbook/pages/${PAGE_ID}/edit?changeSet=12`);
    await type("An hour of work.\n");
    for (const status of [null, 502, null]) {
      later(31_000);
      server.failing = status;
      await returnToTab(client);
      expect(await text()).toHaveValue("An hour of work.\n");
    }
  });

  it("opens with the suggestion as it is now, not as it was at the last visit", async () => {
    const { suggestion } = changeSetServer(file("First version."));
    const { router } = openApp(`/handbook/pages/${PAGE_ID}/edit?changeSet=12`);
    expect(await text()).toHaveValue("First version.\n");
    await act(() => router.navigate({ to: "/handbook/changes/$number", params: { number: "12" } }));
    expect(screen.queryByLabelText("Page text")).not.toBeInTheDocument();

    later(1_000);
    suggestion.proposed = file("First version, with a colleague's text.");
    fireEvent.click(await screen.findByRole("link", { name: "Edit" }));
    expect(await text()).toHaveValue("First version, with a colleague's text.\n");
  });

  it("opens with the suggestion also when the page was not in the change set at the last visit", async () => {
    const { suggestion } = changeSetServer(file("First version."));
    const { router } = openApp(`/handbook/pages/${PAGE_ID}/edit?changeSet=12`);
    const leave = () =>
      act(() => router.navigate({ to: "/handbook/changes/$number", params: { number: "12" } }));
    const edit = async () => fireEvent.click(await screen.findByRole("link", { name: "Edit" }));
    await text();
    await leave();

    later(1_000);
    suggestion.proposed = null;
    await edit();
    expect(await text()).toHaveValue(page.body);
    await leave();

    later(2_000);
    suggestion.proposed = file("Suggested again.");
    await edit();
    expect(await text()).toHaveValue("Suggested again.\n");
  });

  describe("when someone else changed the page there meanwhile", () => {
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save suggestion" }));
    const saved = () => screen.findByText(/^Update VPN$/);
    const open = async () => {
      openApp(`/handbook/pages/${PAGE_ID}/edit?changeSet=12`);
      return text();
    };

    it("saves both changes when they are in different places", async () => {
      const { suggestion } = changeSetServer(file("One.\n\nTwo.\n\nThree."));
      await open();
      suggestion.proposed = file("One.\n\nTwo.\n\nThree, checked.");
      await type("One, by me.\n\nTwo.\n\nThree.\n");
      save();
      await saved();
      expect(suggestion.proposed).toBe(file("One, by me.\n\nTwo.\n\nThree, checked."));
    });

    it("shows both versions of the same place, and saves once that is resolved", async () => {
      const { suggestion, server } = changeSetServer(file("One.\n\nTwo."));
      await open();
      const theirs = file("One, by Ed.\n\nTwo.");
      suggestion.proposed = theirs;
      await type("One, by me.\n\nTwo.\n");
      save();
      expect(await screen.findByText(/^Ed Editor saved changes in the same places/)).toBeInTheDocument();
      // Only the Markdown view shows the marked parts.
      const source = await screen.findByLabelText<HTMLTextAreaElement>(/^Whole page file/);
      expect(source.value).toMatch(/One, by me\.[^]*One, by Ed\.[^]*Two\./);

      const requests = server.requests.length;
      save();
      expect(await screen.findByText("Resolve the marked conflicts before saving.")).toBeInTheDocument();
      expect(server.requests).toHaveLength(requests);
      expect(suggestion.proposed).toBe(theirs);

      fireEvent.change(source, { target: { value: file("One, by Ed and me.\n\nTwo.") } });
      save();
      await saved();
      expect(suggestion.proposed).toBe(file("One, by Ed and me.\n\nTwo."));
    });

    it("combines two first edits of a page", async () => {
      const { suggestion } = changeSetServer(null);
      await open();
      suggestion.proposed = file("Old text.\n\nAdded by Ed.");
      await type("My new start.\n\nOld text.\n");
      save();
      await saved();
      expect(suggestion.proposed).toBe(file("My new start.\n\nOld text.\n\nAdded by Ed."));
    });

    it("keeps the text when they deleted the page, and saves it on a second try", async () => {
      const { suggestion } = changeSetServer(file("One."));
      await open();
      suggestion.deletedBy = "Ed Editor";
      await type("One, by me.\n");
      save();
      expect(await screen.findByText(/^Ed Editor deleted this page in the change set/)).toBeInTheDocument();
      expect(await text()).toHaveValue("One, by me.\n");
      expect(suggestion.deletedBy).not.toBeNull();
      save();
      await saved();
      expect(suggestion).toMatchObject({ proposed: file("One, by me."), deletedBy: null });
    });
  });

  describe("back on the change set's page, where the person may merge", () => {
    const other: ChangeSetItem = { ...item, pageId: "1c8a0e3f-4d5b-4f6a-9b7c-8d9e0f1a2b3c", title: "Wifi" };
    const review = async () => {
      const { client } = openApp("/handbook/changes/12");
      fireEvent.click((await screen.findAllByRole("link", { name: "Edit" }))[0]!);
      await text();
      return async (value: string) => {
        await type(value);
        fireEvent.click(screen.getByRole("button", { name: "Save suggestion" }));
        await screen.findByRole("button", { name: "Merge" });
        await waitFor(() => expect(client.isFetching()).toBe(0));
      };
    };

    it("takes their own change for seen", async () => {
      const { suggestion } = changeSetServer(file("One."));
      const save = await review();
      await save("One, by me.\n");
      expect(suggestion.proposed).toBe(file("One, by me."));
      expect(screen.queryByText("The changes were updated")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Merge" })).toBeEnabled();
    });

    it("asks them to look at what others changed meanwhile, also in the same page", async () => {
      const { suggestion } = changeSetServer(file("One.\n\nTwo."));
      suggestion.others = [other];
      const save = await review();
      suggestion.proposed = file("One.\n\nTwo, by Ed.");
      suggestion.others = [{ ...other, version: "v2" }];
      await save("One, by me.\n\nTwo.\n");
      expect(suggestion.proposed).toBe(file("One, by me.\n\nTwo, by Ed."));
      expect(screen.getByText(/since you opened it: VPN, Wifi\./)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Merge" })).toBeDisabled();
    });
  });
});
