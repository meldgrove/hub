import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogbookOptions, NoteValues } from "@hub/shared/api/logbook";
import type {
  DraftValues,
  EntryDetail,
  ProposalDefaults,
  ProposalPermissions,
  ProposalView,
} from "@hub/shared/api/proposals";
import { later, me, openApp, returnToTab, startServer } from "@/test-app";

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
});
