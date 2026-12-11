import { beforeEach, describe, expect, it, vi } from "vitest";
import { plusDays, type AgendaItem } from "@hub/shared/api/agenda";
import type { EmailList, MeetingList, TaskList } from "@hub/shared/api/overview";
import type { CalendarEvent } from "./connections";
import { enableModule } from "../core/modules";
import { dateIn, startOfDate } from "../core/time";
import { getDb } from "../db/client";
import { teams } from "../db/schema";
import { createPage, createSpace } from "../test/handbook";
import { createUser, request, resetDatabase } from "../test/helpers";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

// The person's accounts; here they are made up.
const accounts = vi.hoisted(() => ({
  tasks: null as unknown,
  emails: null as unknown,
  meetings: null as unknown,
  ranges: [] as { start: Date; end: Date; timeZone: string }[],
}));
vi.mock("./connections/sources", () => ({
  tasksOf: async () => accounts.tasks,
  emailsOf: async () => accounts.emails,
  meetingsOf: async () => ({ state: "ok", items: [] }),
  calendarOf: async (_person: unknown, range: { start: Date; end: Date; timeZone: string }) => {
    accounts.ranges.push(range);
    return accounts.meetings;
  },
}));

const db = getDb();
// People without a time zone of their own see days in UTC.
const today = () => dateIn(new Date(), "UTC");

let ada: string;
let dan: string;

beforeEach(async () => {
  await resetDatabase();
  ada = (await createUser("member", { name: "Ada", email: "ada@example.org" })).id;
  dan = (await createUser("member", { name: "Dan", email: "dan@example.org" })).id;
  accounts.tasks = { state: "not_connected", items: [], sources: 0 } satisfies TaskList;
  accounts.emails = { state: "not_connected", items: [], pickedBy: "gmail" } satisfies EmailList;
  accounts.meetings = { state: "not_connected", items: [] } satisfies MeetingList;
  accounts.ranges = [];
});

const agenda = (userId: string, source: string, days?: number) =>
  request("GET", `/api/v1/agenda/${source}${days === undefined ? "" : `?days=${days}`}`, { userId });

const titles = (items: AgendaItem[]) => items.map((item) => item.title);

describe("the agenda", () => {
  it("lists a person's project tasks due until the last day asked for, overdue ones too", async () => {
    const [team] = await db.insert(teams).values({ directoryId: "/ops", name: "Operations" }).returning();
    const project = await request("POST", "/api/v1/projects", {
      userId: ada,
      body: {
        name: "New office",
        goal: "Move.",
        status: "active",
        ownerId: ada,
        teamId: team!.id,
        memberIds: [dan],
      },
    });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const task = async (title: string, dueDate: string | null, assigneeId = dan) => {
      const created = await request("POST", "/api/v1/projects/P-1/tasks", {
        userId: ada,
        body: { title, assigneeId, dueDate },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
    };
    await task("Order desks", plusDays(today(), -2));
    await task("Book movers", today());
    await task("Plan the party", plusDays(today(), 3));
    await task("Paint the walls", null);
    await task("Ada's own task", today(), ada);
    const inbox = await request("POST", "/api/v1/projects/inbox", {
      userId: ada,
      body: { title: "Send the budget", assigneeId: dan, dueDate: today() },
    });
    expect(inbox.status, JSON.stringify(inbox.body)).toBe(201);

    const now = await agenda(dan, "projects");
    expect(now.status).toBe(200);
    expect(now.body).toMatchObject({ source: "projects", state: "ok", today: today(), rest: 2 });
    expect(titles(now.body.items).sort()).toEqual(["Book movers", "Order desks", "Send the budget"]);
    // A task of the inbox belongs to no project.
    expect(now.body.items.find((item: AgendaItem) => item.title === "Send the budget")).toMatchObject({
      ref: "T-6",
      context: null,
    });
    expect(now.body.items.find((item: AgendaItem) => item.title === "Order desks")).toMatchObject({
      kind: "task",
      ref: "T-1",
      context: "New office",
      due: plusDays(today(), -2),
      url: "/projects/tasks/T-1",
    });

    const week = await agenda(dan, "projects", 7);
    expect(titles(week.body.items).sort()).toEqual([
      "Book movers",
      "Order desks",
      "Plan the party",
      "Send the budget",
    ]);
    expect(week.body.rest).toBe(1);

    // Ada gave Dan these tasks: she waits for them; her own task is hers to do.
    const given = (items: AgendaItem[]) => items.filter((item) => item.kind === "waiting");
    const adaToday = await agenda(ada, "projects");
    expect(titles(given(adaToday.body.items)).sort()).toEqual([
      "Book movers",
      "Order desks",
      "Send the budget",
    ]);
    expect(adaToday.body.items.find((item: AgendaItem) => item.title === "Ada's own task")).toMatchObject({
      kind: "task",
      waitingFor: null,
    });
    expect(adaToday.body.rest).toBe(0);
    const adaWeek = await agenda(ada, "projects", 7);
    expect(given(adaWeek.body.items).find((item) => item.title === "Plan the party")).toMatchObject({
      kind: "waiting",
      waitingFor: "Dan",
      ref: "T-3",
      context: "New office",
      due: plusDays(today(), 3),
    });
  });

  it("lists Logbook steps on their deadline day and steps without one at once", async () => {
    const draft = await request("POST", "/api/v1/logbook/proposals", {
      userId: ada,
      body: {
        title: "Four-day week",
        question: "Should we try a four-day week?",
        body: "Focus time is scarce.",
        proposalText: "We try it for three months.",
        impact: "large",
        reversibility: "two_way",
        deciderId: ada,
        feedbackGiverIds: [dan],
        objectionPeriodDays: 1,
      },
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    // Ada's own draft waits for her without a date.
    expect((await agenda(ada, "logbook")).body.items).toMatchObject([
      { kind: "step", action: "draft", title: "Four-day week", ref: "LB-1", due: null, url: "/logbook/LB-1" },
    ]);

    const submitted = await request("POST", `/api/v1/logbook/proposals/${draft.body.id}/submit`, {
      userId: ada,
      body: { personalDataConfirmed: true },
    });
    expect(submitted.status).toBe(204);
    const [step] = (await request("GET", "/api/v1/logbook/tasks", { userId: dan })).body.items as {
      due: string;
    }[];
    const later = await agenda(dan, "logbook", 14);
    expect(later.body.items).toMatchObject([{ action: "feedback", title: "Four-day week", due: step!.due }]);
    expect((await agenda(dan, "logbook")).body.items).toHaveLength(step!.due <= today() ? 1 : 0);
  });

  it("lists change sets to review for the space's owners and editors only", async () => {
    const owner = await createUser("member", { name: "Olga" });
    const reader = await createUser("member", { name: "Rea" });
    const space = await createSpace({ slug: "it", name: "IT", members: { [owner.id]: "owner" } });
    const laptop = await createPage(space, { title: "Laptop", body: "one\n" });
    const created = await request("POST", "/api/v1/handbook/change-sets", {
      userId: reader.id,
      body: { space: "it", title: "Laptop fixes", description: "" },
    });
    const number = created.body.number as number;
    await request("PUT", `/api/v1/handbook/change-sets/${number}/pages`, {
      userId: reader.id,
      body: { path: "laptop", markdown: laptop.markdown.replace("one", "ONE") },
    });
    // Not submitted yet: nothing to review.
    expect((await agenda(owner.id, "handbook")).body.items).toEqual([]);
    const submitted = await request("POST", `/api/v1/handbook/change-sets/${number}/submit`, {
      userId: reader.id,
      body: {},
    });
    expect(submitted.body.status).toBe("in_review");

    expect((await agenda(owner.id, "handbook")).body.items).toMatchObject([
      { kind: "review", title: "Laptop fixes", ref: `#${number}`, context: "IT", due: null },
    ]);
    expect((await agenda(reader.id, "handbook")).body.items).toEqual([]);
  });

  it("reads Notion tasks with a due date and important emails from the person's accounts", async () => {
    accounts.tasks = {
      state: "ok",
      sources: 1,
      items: [
        {
          id: "n1",
          title: "Send the report",
          url: "https://notion.example.org/n1",
          status: null,
          due: today(),
          source: "Team tasks",
        },
        {
          id: "n2",
          title: "Plan January",
          url: "https://notion.example.org/n2",
          status: null,
          due: null,
          source: "Team tasks",
        },
        {
          id: "n3",
          title: "Renew the domain",
          url: "https://notion.example.org/n3",
          status: null,
          due: `${plusDays(today(), 5)}T09:00:00Z`,
          source: "IT",
        },
      ],
    } satisfies TaskList;
    accounts.emails = {
      state: "ok",
      pickedBy: "ai",
      items: [
        {
          id: "m1",
          from: { name: "Lena Park", email: "lena@example.org" },
          subject: "Grant report",
          preview: "When can we expect it?",
          receivedAt: "2026-12-08T07:00:00Z",
          url: "https://mail.example.org/m1",
          reason: "Asks for a date",
        },
      ],
    } satisfies EmailList;

    const notion = await agenda(dan, "notion");
    expect(notion.body).toMatchObject({ state: "ok", rest: 2 });
    expect(notion.body.items).toMatchObject([
      { id: "n1", kind: "task", context: "Team tasks", due: today(), url: "https://notion.example.org/n1" },
    ]);
    expect(titles((await agenda(dan, "notion", 7)).body.items)).toEqual([
      "Send the report",
      "Renew the domain",
    ]);

    expect((await agenda(dan, "gmail")).body.items).toEqual([
      {
        id: "m1",
        source: "gmail",
        kind: "email",
        action: null,
        count: null,
        title: "Grant report",
        ref: null,
        context: "Lena Park",
        due: null,
        at: "2026-12-08T07:00:00Z",
        waitingFor: null,
        url: "https://mail.example.org/m1",
        note: "Asks for a date",
      },
    ]);
  });

  it("lists the meetings that need the person from tomorrow on: unanswered invitations, open tasks between them", async () => {
    // Ada gave Dan a task: their meetings need Dan's look.
    const [team] = await db.insert(teams).values({ directoryId: "/ops", name: "Operations" }).returning();
    const project = await request("POST", "/api/v1/projects", {
      userId: ada,
      body: {
        name: "New office",
        goal: "Move.",
        status: "active",
        ownerId: ada,
        teamId: team!.id,
        memberIds: [dan],
      },
    });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const task = await request("POST", "/api/v1/projects/P-1/tasks", {
      userId: ada,
      body: { title: "Order desks", assigneeId: dan, dueDate: null },
    });
    expect(task.status, JSON.stringify(task.body)).toBe(201);

    const lena = { email: "lena@partner.example.org", name: "Lena", self: false };
    const me = { email: "dan@example.org", name: "Dan", self: true };
    const event = (
      id: string,
      title: string,
      start: string,
      end: string,
      response: CalendarEvent["response"],
      attendees: CalendarEvent["attendees"],
    ): CalendarEvent => ({
      id,
      uid: `${id}@google.com`,
      recurring: false,
      originalStart: null,
      title,
      start,
      end,
      allDay: start.length === 10,
      location: null,
      joinUrl: null,
      url: `https://calendar.example.org/${id}`,
      private: false,
      response,
      attendees,
      withOthers: attendees.some((attendee) => !attendee.self),
    });
    accounts.meetings = {
      state: "ok",
      items: [
        event(
          "e1",
          "Team retro",
          `${plusDays(today(), 2)}T09:00:00Z`,
          `${plusDays(today(), 2)}T10:00:00Z`,
          "needsAction",
          [me, lena],
        ),
        event(
          "e2",
          "Board meeting",
          `${plusDays(today(), 3)}T13:00:00Z`,
          `${plusDays(today(), 3)}T15:00:00Z`,
          "accepted",
          [me, { email: "ada@example.org", name: null, self: false }, lena],
        ),
        event("e3", "Team day", plusDays(today(), 4), plusDays(today(), 5), "needsAction", [me]),
        // Accepted, nothing open between them: nothing to do.
        event(
          "e5",
          "Coffee",
          `${plusDays(today(), 3)}T08:00:00Z`,
          `${plusDays(today(), 3)}T08:30:00Z`,
          "accepted",
          [me, lena],
        ),
        // Declined: nothing to do, also with Ada.
        event(
          "e6",
          "Lunch with Ada",
          `${plusDays(today(), 2)}T12:00:00Z`,
          `${plusDays(today(), 2)}T13:00:00Z`,
          "declined",
          [me, { email: "ada@example.org", name: null, self: false }],
        ),
        // Began today and runs on: in today's Meetings card.
        event("e4", "Offsite", today(), plusDays(today(), 3), "needsAction", [me]),
      ],
    };

    // Today's invitations are in the Meetings card: the calendar is not even asked.
    expect((await agenda(dan, "calendar")).body).toMatchObject({ state: "ok", items: [] });
    expect(accounts.ranges).toEqual([]);

    const week = await agenda(dan, "calendar", 7);
    expect(accounts.ranges).toEqual([
      {
        start: startOfDate(plusDays(today(), 1), "UTC"),
        end: startOfDate(plusDays(today(), 8), "UTC"),
        timeZone: "UTC",
      },
    ]);
    expect(week.body.items).toMatchObject([
      {
        id: "e1",
        kind: "meeting",
        title: "Team retro",
        action: "answer",
        count: null,
        due: plusDays(today(), 2),
        at: `${plusDays(today(), 2)}T09:00:00.000Z`,
        url: "https://calendar.example.org/e1",
      },
      {
        id: "e2",
        kind: "meeting",
        title: "Board meeting",
        action: null,
        count: 1,
        due: plusDays(today(), 3),
      },
      { id: "e3", kind: "meeting", title: "Team day", action: "answer", due: plusDays(today(), 4), at: null },
    ]);
  });

  it("passes on why an account cannot be read", async () => {
    expect((await agenda(dan, "notion")).body).toMatchObject({ state: "not_connected", items: [], rest: 0 });
    expect((await agenda(dan, "gmail")).body).toMatchObject({ state: "not_connected", items: [] });
    expect((await agenda(dan, "calendar", 7)).body).toMatchObject({ state: "not_connected", items: [] });
  });

  it("has no source while its module is off, and refuses a range too long", async () => {
    await enableModule(db, "projects", false);
    expect((await agenda(dan, "projects")).status).toBe(404);
    expect((await agenda(dan, "slack")).status).toBe(404);
    expect((await agenda(dan, "logbook", 99)).status).toBe(422);
    expect((await request("GET", "/api/v1/agenda/logbook", {})).status).toBe(401);
  });
});
