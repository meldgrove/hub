import { createBrowserHistory } from "@tanstack/react-router";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogbookOptions, NoteValues } from "@hub/shared/api/logbook";
import type {
  DraftValues,
  EntryDetail,
  ProposalDefaults,
  ProposalPermissions,
  ProposalView,
} from "@hub/shared/api/proposals";
import { later, leaveBy, me, openApp, returnToTab, startServer } from "@/test-app";

const kim = { id: me.id, name: me.name };
const ENTRY = "4b5c6d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";

const options: LogbookOptions = {
  teams: [],
  tags: [],
  people: [kim],
  ownerTeamIds: [],
  today: "2026-12-15",
};

const period = {
  feedbackDeadline: "2026-12-22",
  minimumFeedbackDeadline: "2026-12-18",
  objectionPeriodDays: 5,
  minimumObjectionPeriodDays: 3,
};
const defaults: ProposalDefaults = { two_way: period, one_way: period, timeZone: "Europe/Berlin" };

const no = { ok: false, code: null };
const permissions: ProposalPermissions = {
  editDraft: false,
  submit: false,
  newVersion: false,
  startObjectionRound: no,
  ask: false,
  answer: false,
  giveFeedback: false,
  object: false,
  go: false,
  withdrawGo: false,
  extendFeedbackDeadline: false,
  extendObjectionDeadline: false,
  changeReversibility: false,
  manageParticipants: false,
  removeConsentGiverInObjectionRound: false,
  changeDecider: false,
  adminOverride: false,
  publish: true,
  reject: false,
  withdraw: false,
};

const proposal: ProposalView = {
  status: "objection_round",
  reversibility: "two_way",
  reversibilityReason: null,
  question: "Where do we work?",
  feedbackDeadline: "2026-12-08",
  objectionPeriodDays: 5,
  objectionDeadline: "2026-12-14",
  timeZone: "Europe/Berlin",
  readySince: "2026-12-14T23:00:00.000Z",
  currentVersion: 1,
  proposer: kim,
  decider: { ...kim, hasAccess: true },
  versions: [
    {
      id: ENTRY,
      number: 1,
      text: "We move.",
      changeNote: null,
      createdAt: "2026-12-01T09:00:00Z",
      author: kim,
    },
  ],
  participants: [],
  questions: [],
  feedback: [],
  objections: [],
  gos: [],
  permissions,
  deciderChange: { ...no, reasonRequired: false },
  choices: { feedbackGivers: [], consentGivers: [], deciders: [], consentGiversForOneWay: [] },
  readiness: { ready: true, criteria: [] },
  objectionHandlingRequired: false,
  submissionGaps: [],
  viewerIsConsentGiver: false,
};

function entry(overrides: Partial<EntryDetail>): EntryDetail {
  return {
    id: ENTRY,
    number: 7,
    type: "update",
    status: "published",
    title: "Move the office",
    summary: "We move in March.",
    body: "",
    rationale: "",
    impact: "medium",
    pinned: false,
    team: null,
    author: kim,
    links: [],
    tags: [],
    affectedTeams: [],
    related: [],
    supersedes: null,
    supersededBy: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    submittedAt: null,
    publishedAt: "2026-12-01T09:00:00.000Z",
    editedAt: null,
    isProposal: false,
    decision: null,
    outcome: null,
    involved: [],
    addenda: [],
    may: { edit: true, addAddendum: true, changeImpact: false },
    proposal: null,
    ...overrides,
  };
}

const note: NoteValues = {
  type: "update",
  title: "Move the office",
  summary: "We move in March.",
  body: "",
  rationale: "",
  impact: "medium",
  teamId: null,
  affectedTeamIds: [],
  tagIds: [],
  links: [],
  related: [],
};

const draft: DraftValues = {
  title: "Move the office",
  question: "Where do we work?",
  summary: null,
  body: "",
  proposalText: "",
  impact: null,
  reversibility: "two_way",
  reversibilityReason: "",
  deciderId: me.id,
  consentGiverIds: [],
  feedbackGiverIds: [],
  affectedTeamIds: [],
  teamId: null,
  tagIds: [],
  feedbackDeadline: "2026-12-22",
  objectionPeriodDays: 5,
  supersedes: null,
  reviewDate: null,
  links: [],
  related: [],
};

/** Each form of the Logbook: its address, the entry behind it and a field to type in. */
const forms = [
  { name: "a new entry", path: "/logbook/new", detail: null, field: /^Title/ },
  { name: "a new proposal", path: "/logbook/propose", detail: null, field: /^Title/ },
  { name: "an update's editor", path: "/logbook/LB-7/edit", detail: entry({}), field: /^Title/ },
  {
    name: "a draft's editor",
    path: "/logbook/LB-7/edit",
    detail: entry({ type: "decision", status: "draft", isProposal: true }),
    field: /^Title/,
  },
  {
    name: "the decision",
    path: "/logbook/LB-7/decide",
    detail: entry({ type: "decision", status: "objection_round", isProposal: true, proposal }),
    field: /^Rationale/,
  },
];

function serve(detail: EntryDetail | null) {
  return startServer({
    "GET /logbook/options": () => ({ body: options }),
    "GET /logbook/proposal-defaults": () => ({ body: defaults }),
    "GET /logbook/picker": () => ({ body: { items: [] } }),
    ...(detail && { "GET /logbook/entries/LB-7": () => ({ body: detail }) }),
    "GET /logbook/entries/LB-7/note": () => ({ body: note }),
    "GET /logbook/entries/LB-7/draft": () => ({ body: draft }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Logbook forms", () => {
  it.each(forms)(
    "$name keeps the text when reading its data again fails",
    async ({ path, detail, field }) => {
      const server = serve(detail);
      const { client } = openApp(path);
      fireEvent.change(await screen.findByLabelText(field), { target: { value: "Typed for an hour" } });

      later(61_000);
      server.failing = 502;
      await returnToTab(client);
      const reads = client.getQueryCache().findAll({ queryKey: ["logbook"] });
      expect(reads.map((query) => query.state.status)).toContain("error");
      expect(screen.getByLabelText(field)).toHaveValue("Typed for an hour");
    },
  );

  it.each(forms)("$name asks before the person leaves what they typed", async ({ path, detail, field }) => {
    serve(detail);
    const { router } = openApp(path);
    fireEvent.change(await screen.findByLabelText(field), { target: { value: "Typed for an hour" } });
    const tasks = screen.getByRole("link", { name: "My tasks" });

    await leaveBy(tasks, "Cancel");
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getByLabelText(field)).toHaveValue("Typed for an hour");
    await leaveBy(tasks, "Leave");
    await waitFor(() => expect(router.state.location.pathname).toBe("/tasks"));
  });

  it.each(forms)("$name does not ask while nothing is typed", async ({ path, detail, field }) => {
    serve(detail);
    const { router } = openApp(path);
    await screen.findByLabelText(field);
    fireEvent.click(screen.getByRole("link", { name: "My tasks" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/tasks"));
  });

  it.each([
    {
      form: forms[2]!,
      button: "Save changes",
      request: `PUT /entries/${ENTRY}/note`,
      reply: { revision: 2 },
    },
    { form: forms[3]!, button: "Save draft", request: `PUT /proposals/${ENTRY}`, reply: {} },
    {
      form: forms[4]!,
      button: "Publish the decision",
      request: `POST /proposals/${ENTRY}/publish`,
      reply: {},
    },
  ])("$form.name does not ask after saving", async ({ form, button, request, reply }) => {
    const server = serve(form.detail);
    server.routes[request.replace(" ", " /logbook")] = () => ({ body: reply });
    const { router } = openApp(form.path);
    fireEvent.change(await screen.findByLabelText(form.field), { target: { value: "Typed for an hour" } });
    const confirm = screen.queryByRole("checkbox");
    if (confirm) fireEvent.click(confirm);
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/logbook/LB-7"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks also when another kind of entry would replace the form", async () => {
    serve(null);
    const { router } = openApp("/logbook/new?type=learning");
    fireEvent.change(await screen.findByLabelText(/^Title/), { target: { value: "Typed for an hour" } });
    act(() => void router.navigate({ to: "/logbook/new", search: { type: "update" } }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveValue("Typed for an hour");
  });

  it.each([
    { button: "Remove", request: "remove", message: "This person has an open objection." },
    { button: "Replace", request: "replace", message: "This person is not a consent giver." },
  ])("$button says why the server refused the person it is about", async ({ button, request, message }) => {
    const sam = { id: "0f1e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f", name: "Sam Example" };
    const listed: ProposalView = {
      ...proposal,
      reversibility: "one_way",
      participants: [
        {
          person: sam,
          role: "consent_giver",
          hasAccess: true,
          state: "waiting",
          removal: { ok: true, code: null, reasonRequired: false },
          replacements: [me.id],
        },
      ],
    };
    const server = serve(
      entry({ type: "decision", status: "objection_round", isProposal: true, proposal: listed }),
    );
    server.routes[`POST /logbook/proposals/${ENTRY}/participants/${request}`] = () => ({
      status: 422,
      body: {
        error: {
          code: "validation_error",
          message: "Check the highlighted fields",
          fields: { personId: message },
        },
      },
    });
    openApp("/logbook/LB-7");
    fireEvent.click(await screen.findByRole("button", { name: button }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.submit(dialog.querySelector("form")!);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });

  it("asks before the browser's Back closes a dialog with typed text", async () => {
    serve(entry({}));
    // Only the browser's own history can stop Back.
    window.history.replaceState(null, "", "/tasks");
    const history = createBrowserHistory();
    const { router } = openApp("/tasks", history);
    await screen.findAllByRole("link", { name: "My tasks" });
    await act(() => router.navigate({ to: "/logbook/$ref", params: { ref: "LB-7" } }));
    fireEvent.click(await screen.findByRole("button", { name: "Add an addendum" }));
    const field = within(await screen.findByRole("dialog")).getByRole("textbox");
    fireEvent.change(field, { target: { value: "Typed for an hour" } });
    act(() => window.history.back());
    expect(await screen.findByRole("alertdialog", { name: "Leave without saving?" })).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("Typed for an hour");
    history.destroy();
  });

  it("an entry keeps an addendum being written when reading it again fails", async () => {
    const server = serve(entry({}));
    const { client } = openApp("/logbook/LB-7");
    fireEvent.click(await screen.findByRole("button", { name: "Add an addendum" }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByRole("textbox");
    fireEvent.change(field, { target: { value: "Typed for an hour" } });

    later(61_000);
    server.failing = 502;
    await returnToTab(client);
    expect(within(screen.getByRole("dialog")).getByRole("textbox")).toHaveValue("Typed for an hour");
  });

  it("an addendum being written stays open under the cover of an ended session", async () => {
    const server = serve(entry({}));
    const { client } = openApp("/logbook/LB-7");
    fireEvent.click(await screen.findByRole("button", { name: "Add an addendum" }));
    const field = within(await screen.findByRole("dialog")).getByRole("textbox");
    fireEvent.change(field, { target: { value: "Typed for an hour" } });
    server.failing = 401;
    await returnToTab(client);
    const cover = screen.getByRole("dialog", { name: "Your session ended" });
    const signIn = within(cover).getByRole("link");
    // A click, the focus or Escape outside of a dialog closes it otherwise.
    signIn.addEventListener("click", (event) => event.preventDefault());
    // jsdom does not know the class that lets the cover take clicks.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await user.click(signIn);
    await user.keyboard("{Escape}");
    expect(cover).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("Typed for an hour");
  });

  describe("when someone else moves the proposal on", () => {
    const at = (change: Partial<ProposalView>, may: Partial<ProposalPermissions> = {}) => {
      const next = { ...proposal, ...change, permissions: { ...permissions, publish: false, ...may } };
      return entry({ type: "decision", status: next.status, isProposal: true, proposal: next });
    };
    /** The page reads the entry again; resolves when it shows `sign` of the new state. */
    const readAgain = async (app: ReturnType<typeof openApp>, server: Server, detail: EntryDetail) => {
      server.routes["GET /logbook/entries/LB-7"] = () => ({ body: detail });
      later(61_000);
      await returnToTab(app.client);
      await waitFor(() => expect(document.body).toHaveTextContent(NEW_STATE));
    };
    type Server = ReturnType<typeof serve>;
    const NEW_STATE = "The new question";
    const question = NEW_STATE;
    const open = async (button: string) => {
      const trigger = await screen.findByRole("button", { name: button });
      fireEvent.click(trigger);
      const dialog = await screen.findByRole("dialog");
      return { trigger, dialog };
    };
    const write = (dialog: HTMLElement) =>
      fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Typed for an hour" } });
    const sam = { id: "0f1e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f", name: "Sam Example" };

    it("keeps feedback when the objection round starts, also once the server refused it", async () => {
      const server = serve(at({ status: "feedback" }, { giveFeedback: true }));
      const app = openApp("/logbook/LB-7");
      const { trigger, dialog } = await open("Give feedback");
      write(dialog);
      await readAgain(app, server, at({ question }));
      expect(trigger).not.toBeInTheDocument();
      expect(within(dialog).getByRole("textbox")).toHaveValue("Typed for an hour");

      const message = "Feedback is possible in the feedback phase";
      server.routes[`POST /logbook/proposals/${ENTRY}/responses`] = () => ({
        status: 403,
        body: { error: { code: "forbidden", message } },
      });
      fireEvent.submit(dialog.querySelector("form")!);
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
      expect(within(dialog).getByRole("textbox")).toHaveValue("Typed for an hour");
    });

    it("a dialog says once what is wrong with a field", async () => {
      const server = serve(at({ status: "feedback" }, { giveFeedback: true }));
      const fields = { personalDataConfirmed: "Confirm that the text has no personal data" };
      server.routes[`POST /logbook/proposals/${ENTRY}/responses`] = () => ({
        status: 422,
        body: { error: { code: "validation_error", message: "Check the highlighted fields", fields } },
      });
      openApp("/logbook/LB-7");
      const { dialog } = await open("Give feedback");
      write(dialog);
      fireEvent.submit(dialog.querySelector("form")!);
      // In one place only: a second one makes findByText fail.
      expect(await within(dialog).findByText(fields.personalDataConfirmed)).toBeVisible();
    });

    it("names people that are loaded only after the dialog opened", async () => {
      const choices = { ...proposal.choices, consentGiversForOneWay: [sam.id] };
      const server = serve(at({ reversibility: "two_way", choices }, { changeReversibility: true }));
      let load = () => {};
      server.routes["GET /logbook/options"] = () =>
        new Promise((resolve) => (load = () => resolve({ body: { ...options, people: [sam] } })));
      openApp("/logbook/LB-7");
      const { dialog } = await open("Make one-way");
      load();
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      await user.click(within(dialog).getByRole("combobox"));
      expect(await screen.findByText("Sam Example")).toBeInTheDocument();
    });

    it("keeps a rejection when the proposer withdraws, and asks before leaving", async () => {
      const server = serve(at({}, { reject: true }));
      const app = openApp("/logbook/LB-7");
      const { dialog } = await open("Reject");
      write(dialog);
      await readAgain(app, server, at({ question, status: "withdrawn" }));
      expect(within(dialog).getByRole("textbox")).toHaveValue("Typed for an hour");
      act(() => void app.router.navigate({ to: "/tasks" }));
      expect(await screen.findByRole("alertdialog", { name: "Leave without saving?" })).toBeInTheDocument();
    });

    it("keeps the reason to remove somebody who is gone from the list, and still names them", async () => {
      const participants: ProposalView["participants"] = [
        {
          person: sam,
          role: "consent_giver",
          hasAccess: true,
          state: "waiting",
          removal: { ok: true, code: null, reasonRequired: true },
          replacements: [],
        },
      ];
      const server = serve(at({ reversibility: "one_way", participants }));
      const app = openApp("/logbook/LB-7");
      const { dialog } = await open("Remove");
      write(dialog);
      await readAgain(app, server, at({ question, reversibility: "one_way" }));
      fireEvent.click(within(dialog).getByRole("checkbox"));
      fireEvent.submit(dialog.querySelector("form")!);
      await waitFor(() =>
        expect(server.requests).toContainEqual({
          method: "POST",
          path: `/logbook/proposals/${ENTRY}/participants/remove`,
          body: {
            personId: sam.id,
            role: "consent_giver",
            reason: "Typed for an hour",
            personalDataConfirmed: true,
          },
        }),
      );
    });

    it("gives the Go on the version that was read, and says that there is a new one", async () => {
      const server = serve(at({}, { go: true }));
      const app = openApp("/logbook/LB-7");
      const { dialog } = await open("Give your Go");
      await readAgain(app, server, at({ question, currentVersion: 2 }, { go: true }));
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Version 2 was added");
      fireEvent.submit(dialog.querySelector("form")!);
      await waitFor(() =>
        expect(server.requests).toContainEqual(
          expect.objectContaining({
            path: `/logbook/proposals/${ENTRY}/go`,
            body: { version: 1, text: null, personalDataConfirmed: false },
          }),
        ),
      );
    });

    it("keeps a decision when a new version arrives, and says so", async () => {
      const server = serve(at({}, { publish: true }));
      const app = openApp("/logbook/LB-7/decide");
      fireEvent.change(await screen.findByLabelText(/^Rationale/), {
        target: { value: "Typed for an hour" },
      });
      await readAgain(app, server, at({ question, currentVersion: 2 }));
      expect(screen.getByLabelText(/^Rationale/)).toHaveValue("Typed for an hour");
      expect(screen.getByRole("alert")).toHaveTextContent("Version 2 was added");
      expect(screen.getByText(/Publish the decision on version 1/)).toBeInTheDocument();
    });

    it("keeps a draft's text when it was submitted in another tab", async () => {
      const server = serve(at({ status: "draft" }));
      const app = openApp("/logbook/LB-7/edit");
      fireEvent.change(await screen.findByLabelText(/^Title/), { target: { value: "Typed for an hour" } });
      server.routes["GET /logbook/entries/LB-7"] = () => ({ body: at({ status: "feedback" }) });
      later(61_000);
      await returnToTab(app.client);
      await waitFor(() =>
        expect(app.client.getQueryData<EntryDetail>(["logbook", "entry", "LB-7"])?.status).toBe("feedback"),
      );
      // The redirect would come with the next render.
      await act(() => Promise.resolve());
      expect(app.router.state.location.pathname).toBe("/logbook/LB-7/edit");
      expect(screen.getByLabelText(/^Title/)).toHaveValue("Typed for an hour");
    });
  });

  it("a dialog starts empty each time, takes no text while sending, and gives the focus back", async () => {
    const server = serve(entry({}));
    let answer = (_: { body: unknown }) => {};
    server.routes[`POST /logbook/entries/${ENTRY}/addenda`] = () =>
      new Promise<{ body: unknown }>((resolve) => (answer = resolve));
    openApp("/logbook/LB-7");
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const button = await screen.findByRole("button", { name: "Add an addendum" });
    await user.click(button);
    await user.type(within(screen.getByRole("dialog")).getByRole("textbox"), "Typed");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(button).toHaveFocus();

    await user.click(button);
    const field = within(screen.getByRole("dialog")).getByRole("textbox");
    expect(field).toHaveValue("");
    await user.type(field, "Typed again");
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => expect(field).toBeDisabled());
    answer({ body: {} });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
