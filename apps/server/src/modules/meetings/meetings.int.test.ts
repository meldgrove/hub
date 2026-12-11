import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { issueCredential } from "../../agents/credentials";
import { setAiClientFactoryForTests, type AiClient, type JsonRequest } from "../../ai";
import { resetConfigForTests } from "../../config";
import { enableModule } from "../../core/modules";
import { getDb } from "../../db/client";
import { oauthClients, oauthGrants } from "../../db/schema";
import { indexKnowledge } from "../../knowledge/indexer";
import { createUser, request, resetDatabase } from "../../test/helpers";
import { GOOGLE_SCOPES } from "../connections/google";
import { saveConnection } from "../connections/store";
import { deleteOldLogs } from "./commands";
import { meetingsKnowledge } from "./knowledge";
import { meetingSkips, meetings } from "./schema";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

const db = getDb();

// Thursday, 10 December 2026, noon (UTC: the people have no time zone yet).
const NOW = new Date("2026-12-10T12:00:00Z");
const at = (time: string, date = "2026-12-10") => ({ dateTime: `${date}T${time}:00Z` });

type GoogleEvent = {
  id: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  [field: string]: unknown;
};

/** Each person's Google calendar, by access token. */
const calendars = new Map<string, GoogleEvent[]>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const when = (time: { dateTime?: string; date?: string }) => Date.parse(time.dateTime ?? time.date!);

function fakeGoogle() {
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    const events = calendars.get(token) ?? [];
    if (`${url.origin}${url.pathname}` === EVENTS) {
      const min = Date.parse(url.searchParams.get("timeMin")!);
      const max = Date.parse(url.searchParams.get("timeMax")!);
      return json({ items: events.filter((event) => when(event.end) > min && when(event.start) < max) });
    }
    if (`${url.origin}${url.pathname}`.startsWith(`${EVENTS}/`)) {
      const event = events.find((item) => item.id === decodeURIComponent(url.pathname.split("/").pop()!));
      return event ? json(event) : json({ error: { code: 404 } }, 404);
    }
    throw new Error(`Unexpected request to ${url.origin}${url.pathname}`);
  });
}

async function connectGoogle(userId: string, token: string) {
  await saveConnection(db, {
    userId,
    provider: "google",
    accountId: `google-${userId}`,
    accountName: `${token}@example.org`,
    tokens: {
      accessToken: token,
      refreshToken: "refresh",
      expiresAt: new Date(Date.now() + 3600_000),
      scopes: ["openid", "email", ...Object.values(GOOGLE_SCOPES)],
    },
  });
}

const person = (email: string, extra: Record<string, unknown> = {}) => ({
  email,
  responseStatus: "accepted",
  ...extra,
});

/** The same meeting in Kim's and in Lea's calendar: other ids, the same iCalendar UID. */
function budgetReview(self: "kim" | "lea"): GoogleEvent {
  return {
    id: self === "kim" ? "kim-budget" : "lea-budget",
    status: "confirmed",
    summary: "Budget review",
    start: at("09:00"),
    end: at("10:00"),
    iCalUID: "budget@google.com",
    htmlLink: "https://calendar.google.com/event?eid=budget",
    attendees: [
      person("kim@example.org", { displayName: "Kim K", self: self === "kim" }),
      person("lea@example.org", { displayName: "Lea L", self: self === "lea" }),
      person("anna@partner.example.net", { displayName: "Anna Partner" }),
      person("room-1@resource.calendar.google.com", { resource: true }),
    ],
  };
}

function weekly(date: string, self: "kim" | "lea"): GoogleEvent {
  return {
    id: `${self}-weekly_${date.replaceAll("-", "")}`,
    status: "confirmed",
    summary: "Weekly sync",
    start: at("13:00", date),
    end: at("13:30", date),
    iCalUID: "weekly@google.com",
    recurringEventId: `${self}-weekly`,
    originalStartTime: at("13:00", date),
    attendees: [
      person("kim@example.org", { self: self === "kim" }),
      person("lea@example.org", { self: self === "lea" }),
    ],
  };
}

let kim: string;
let lea: string;
let ola: string;
let ada: string;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await resetDatabase();
  process.env.GOOGLE_CLIENT_ID = "google-client";
  process.env.GOOGLE_CLIENT_SECRET = "google-secret";
  resetConfigForTests();
  ada = (await createUser("admin", { email: "ada@example.org", name: "Ada" })).id;
  kim = (await createUser("member", { email: "kim@example.org", name: "Kim" })).id;
  lea = (await createUser("member", { email: "lea@example.org", name: "Lea" })).id;
  ola = (await createUser("member", { email: "ola@example.org", name: "Ola" })).id;
  await connectGoogle(kim, "kim");
  await connectGoogle(lea, "lea");
  calendars.clear();
  calendars.set("kim", [
    budgetReview("kim"),
    {
      id: "kim-solo",
      summary: "Focus",
      start: at("07:00"),
      end: at("08:00"),
      iCalUID: "solo@google.com",
    },
    {
      id: "kim-declined",
      summary: "Vendor demo",
      start: at("08:00"),
      end: at("08:30"),
      iCalUID: "demo@google.com",
      attendees: [
        person("kim@example.org", { self: true, responseStatus: "declined" }),
        person("x@example.net"),
      ],
    },
    {
      id: "kim-all-day",
      summary: "Offsite",
      start: { date: "2026-12-09" },
      end: { date: "2026-12-10" },
      iCalUID: "offsite@google.com",
      attendees: [person("kim@example.org", { self: true }), person("lea@example.org")],
    },
    {
      id: "kim-later",
      summary: "Board call",
      start: at("15:00"),
      end: at("16:00"),
      iCalUID: "board@google.com",
      attendees: [person("kim@example.org", { self: true }), person("lea@example.org")],
    },
    weekly("2026-12-03", "kim"),
    weekly("2026-12-10", "kim"),
  ]);
  calendars.set("lea", [
    budgetReview("lea"),
    {
      id: "lea-private",
      summary: "1:1 about my contract",
      visibility: "private",
      start: at("10:30"),
      end: at("11:00"),
      iCalUID: "private@google.com",
      attendees: [person("lea@example.org", { self: true }), person("ada@example.org")],
    },
    {
      // Monday: more than two working days ago.
      id: "lea-monday",
      summary: "Planning",
      start: at("10:00", "2026-12-07"),
      end: at("11:00", "2026-12-07"),
      iCalUID: "planning@google.com",
      attendees: [person("lea@example.org", { self: true }), person("ada@example.org")],
    },
    weekly("2026-12-03", "lea"),
    weekly("2026-12-10", "lea"),
  ]);
  fakeGoogle();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setAiClientFactoryForTests(null);
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  resetConfigForTests();
});

const overview = async (userId: string) =>
  (await request("GET", "/api/v1/meetings/overview", { userId })).body;

async function logOf(userId: string, eventId: string, status = 201): Promise<string> {
  const response = await request("POST", "/api/v1/meetings/logs/from-calendar", {
    userId,
    body: { eventId },
  });
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  return response.body.id as string;
}

const read = async (userId: string, id: string) => {
  const response = await request("GET", `/api/v1/meetings/logs/${id}`, { userId });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body;
};

async function write(userId: string, id: string, notes: string, title = "Budget review") {
  const { updatedAt } = await read(userId, id);
  return request("PUT", `/api/v1/meetings/logs/${id}`, { userId, body: { title, notes, updatedAt } });
}

describe("meetings to log", () => {
  it("asks every person of a meeting after it, until the first one writes the log", async () => {
    // Not asked: alone, declined, all day, not over yet, private, older than two working days.
    const forKim = await overview(kim);
    expect(forKim).toMatchObject({ state: "ok", today: [] });
    expect(forKim.toLog).toEqual([
      {
        eventId: "kim-budget",
        title: "Budget review",
        start: "2026-12-10T09:00:00Z",
        end: "2026-12-10T10:00:00Z",
        others: 2,
        logId: null,
        draft: false,
      },
    ]);
    expect((await overview(lea)).toLog.map((meeting: { eventId: string }) => meeting.eventId)).toEqual([
      "lea-budget",
    ]);
    // Last week's meeting of the series is on the meetings page, with Monday's.
    const unlogged = (await request("GET", "/api/v1/meetings/unlogged", { userId: lea })).body;
    expect(unlogged.items.map((meeting: { eventId: string }) => meeting.eventId)).toEqual([
      "lea-budget",
      "lea-monday",
      "lea-weekly_20261203",
    ]);

    // Kim starts the log; Lea opens the same one.
    const id = await logOf(kim, "kim-budget");
    expect(await logOf(lea, "lea-budget", 200)).toBe(id);
    const log = await read(lea, id);
    expect(log).toMatchObject({
      title: "Budget review",
      startsAt: "2026-12-10T09:00:00.000Z",
      fromCalendar: true,
      notes: "",
      writtenBy: { id: kim, name: "Kim" },
      canEdit: true,
      canDelete: false,
      canSuggest: false,
      previous: null,
    });
    // The room is left out; the people of the Hub carry their Hub names.
    expect(log.attendees).toEqual([
      { name: "Kim", email: "kim@example.org", personId: kim, internal: true },
      { name: "Lea", email: "lea@example.org", personId: lea, internal: true },
      { name: "Anna Partner", email: "anna@partner.example.net", personId: null, internal: false },
    ]);
    // Started but empty: still asked, with the log.
    expect((await overview(lea)).toLog).toMatchObject([{ eventId: "lea-budget", logId: id }]);

    expect((await write(lea, id, "We go with the smaller venue.")).body).toEqual({ changed: true });
    expect((await overview(lea)).toLog).toEqual([]);
    expect((await overview(kim)).toLog).toEqual([]);
  });

  it("lets every member read a log, and only its people write in it", async () => {
    const id = await logOf(kim, "kim-budget");
    await write(kim, id, "First notes.");
    const forOla = await read(ola, id);
    expect(forOla).toMatchObject({ notes: "First notes.", canEdit: false, canDelete: false });
    expect((await write(ola, id, "Mine now")).status).toBe(403);
    const decision = await request("POST", `/api/v1/meetings/logs/${id}/decisions`, {
      userId: ola,
      body: { text: "Nope" },
    });
    expect(decision.status).toBe(403);
    expect((await request("DELETE", `/api/v1/meetings/logs/${id}`, { userId: lea })).status).toBe(403);

    // A change based on an old version is refused instead of overwriting Kim's.
    const stale = (await read(lea, id)).updatedAt;
    await write(kim, id, "Second notes.");
    const late = await request("PUT", `/api/v1/meetings/logs/${id}`, {
      userId: lea,
      body: { title: "Budget review", notes: "Lea's notes", updatedAt: stale },
    });
    expect(late.status).toBe(409);
    expect((await read(lea, id)).history.map((event: { action: string }) => event.action)).toEqual([
      "log.changed",
      "log.changed",
      "log.created",
    ]);
    expect((await read(lea, id)).history[0]).toMatchObject({
      actor: { id: kim, name: "Kim" },
      before: "# Budget review\n\nFirst notes.",
      after: "# Budget review\n\nSecond notes.",
    });

    // Admins delete any log.
    expect((await request("DELETE", `/api/v1/meetings/logs/${id}`, { userId: ada })).status).toBe(204);
    expect((await request("GET", `/api/v1/meetings/logs/${id}`, { userId: kim })).status).toBe(404);
  });

  it("closes a meeting for everyone with Don't log, and never logs private ones", async () => {
    expect(
      (await request("POST", "/api/v1/meetings/skips", { userId: lea, body: { eventId: "lea-budget" } }))
        .status,
    ).toBe(204);
    expect((await overview(kim)).toLog).toEqual([]);
    expect((await request("GET", "/api/v1/meetings/unlogged", { userId: kim })).body.items).toMatchObject([
      { eventId: "kim-weekly_20261203" },
    ]);

    const private_ = await request("POST", "/api/v1/meetings/logs/from-calendar", {
      userId: lea,
      body: { eventId: "lea-private" },
    });
    expect(private_.status).toBe(409);
    const missing = await request("POST", "/api/v1/meetings/logs/from-calendar", {
      userId: lea,
      body: { eventId: "kim-budget" },
    });
    expect(missing.status).toBe(404);
    // Without a connected calendar.
    const unconnected = await request("POST", "/api/v1/meetings/logs/from-calendar", {
      userId: ola,
      body: { eventId: "kim-budget" },
    });
    expect(unconnected.body.error.code).toBe("calendar_not_connected");

    // Nobody starts its log afterwards, not even from an old page or an AI app.
    const late = await request("POST", "/api/v1/meetings/logs/from-calendar", {
      userId: kim,
      body: { eventId: "kim-budget" },
    });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe("skipped");

    // A log someone started without writing in it goes; a written one stays.
    const empty = await logOf(kim, "kim-weekly_20261203");
    expect(
      (
        await request("POST", "/api/v1/meetings/skips", {
          userId: kim,
          body: { eventId: "kim-weekly_20261203" },
        })
      ).status,
    ).toBe(204);
    expect((await request("GET", `/api/v1/meetings/logs/${empty}`, { userId: kim })).status).toBe(404);
    await db.delete(meetingSkips); // Kim changes her mind: only for this test.
    const id = await logOf(kim, "kim-weekly_20261203");
    await write(kim, id, "Logged after all.");
    const skip = await request("POST", "/api/v1/meetings/skips", {
      userId: kim,
      body: { eventId: "kim-weekly_20261203" },
    });
    expect(skip.status).toBe(409);
    expect(skip.body.error.code).toBe("logged");
  });
});

describe("the transcript", () => {
  const paste = (userId: string, id: string, transcript: string, updatedAt: string | null) =>
    request("PUT", `/api/v1/meetings/logs/${id}/transcript`, { userId, body: { transcript, updatedAt } });

  it("is pasted by the meeting's people, read by every member, and counts as written", async () => {
    const id = await logOf(kim, "kim-budget");
    expect((await overview(lea)).toLog).toMatchObject([{ eventId: "lea-budget", logId: id }]);

    const pasted = await paste(
      kim,
      id,
      "  Kim: The smaller venue is enough.\nAnna: We send the quote.\n",
      null,
    );
    expect(pasted.status, JSON.stringify(pasted.body)).toBe(200);
    expect(pasted.body).toEqual({ changed: true });
    const seen = await read(ola, id);
    expect(seen.transcript).toBe("Kim: The smaller venue is enough.\nAnna: We send the quote.");
    expect(seen.transcriptUpdatedAt).toEqual(expect.any(String));
    expect((await paste(ola, id, "Mine.", seen.transcriptUpdatedAt)).status).toBe(403);

    // A transcript someone saved meanwhile is not overwritten; the notes are not affected.
    const stale = await paste(lea, id, "Lea's copy.", null);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("changed");
    expect((await paste(lea, id, "Lea's copy.", seen.transcriptUpdatedAt)).status).toBe(200);
    expect((await write(kim, id, "Smaller venue.")).status).toBe(200);
    expect((await read(kim, id)).history.slice(0, 2)).toMatchObject([
      { action: "log.changed" },
      {
        action: "transcript.changed",
        actor: { id: lea },
        before: "Kim: The smaller venue is enough.\nAnna: We send the quote.",
        after: "Lea's copy.",
      },
    ]);

    // The meeting counts as logged: nobody is asked, and Don't log keeps the log.
    expect((await overview(lea)).toLog).toEqual([]);
    expect((await write(kim, id, "")).status).toBe(200);
    expect((await overview(lea)).toLog).toEqual([]);
    const skip = await request("POST", "/api/v1/meetings/skips", {
      userId: lea,
      body: { eventId: "lea-budget" },
    });
    expect(skip.status).toBe(409);
    expect(skip.body.error.code).toBe("logged");
  });
});

describe("decisions and tasks", () => {
  it("puts tasks into the inbox of Projects and shows them to every reader", async () => {
    const id = await logOf(kim, "kim-budget");
    const decision = await request("POST", `/api/v1/meetings/logs/${id}/decisions`, {
      userId: kim,
      body: { text: "We go with the smaller venue." },
    });
    expect(decision.status).toBe(201);
    const task = await request("POST", `/api/v1/meetings/logs/${id}/tasks`, {
      userId: kim,
      body: { title: "Book the venue", assigneeId: lea, dueDate: "2026-12-15" },
    });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    expect(task.body).toMatchObject({ taskNumber: 1 });

    // In Lea's inbox, with a link back to the log; nobody else sees it there.
    const inbox = (await request("GET", "/api/v1/projects/inbox", { userId: lea })).body.items;
    expect(inbox).toMatchObject([{ number: 1, title: "Book the venue", project: null }]);
    const detail = (await request("GET", "/api/v1/projects/tasks/T-1", { userId: lea })).body;
    expect(detail.description).toBe(
      `From the meeting log "Budget review": http://localhost:3000/meetings/${id}`,
    );
    expect((await request("GET", "/api/v1/projects/tasks/T-1", { userId: ola })).status).toBe(404);

    // The log shows the task to every reader; the link only to who may open it.
    expect((await read(ola, id)).tasks).toEqual([
      {
        id: expect.any(String),
        title: "Book the venue",
        assignee: { id: lea, name: "Lea" },
        dueDate: "2026-12-15",
        taskNumber: null,
        done: false,
      },
    ]);
    expect((await read(lea, id)).tasks).toMatchObject([{ taskNumber: 1, done: false }]);
    await request("PATCH", "/api/v1/projects/tasks/T-1", { userId: lea, body: { status: "done" } });
    expect((await read(ola, id)).tasks).toMatchObject([{ done: true }]);
    expect((await read(ola, id)).decisions).toEqual([
      { id: expect.any(String), text: "We go with the smaller venue." },
    ]);

    // Deleting the log keeps the task.
    expect((await request("DELETE", `/api/v1/meetings/logs/${id}`, { userId: kim })).status).toBe(204);
    expect((await request("GET", "/api/v1/projects/tasks/T-1", { userId: lea })).status).toBe(200);
  });

  it("keeps tasks only in the log while Projects is off", async () => {
    await enableModule(db, "projects", false);
    const id = await logOf(kim, "kim-budget");
    const task = await request("POST", `/api/v1/meetings/logs/${id}/tasks`, {
      userId: kim,
      body: { title: "Book the venue", assigneeId: lea },
    });
    expect(task.body).toMatchObject({ taskNumber: null });
    expect((await read(kim, id)).tasks).toMatchObject([
      { title: "Book the venue", taskNumber: null, done: null },
    ]);
    await enableModule(db, "projects", true);
    expect((await request("GET", "/api/v1/projects/inbox", { userId: lea })).body.items).toEqual([]);
  });

  it("shows the last log of a series and its open tasks, also on the overview before the meeting", async () => {
    const last = await logOf(kim, "kim-weekly_20261203");
    await request("POST", `/api/v1/meetings/logs/${last}/tasks`, {
      userId: kim,
      body: { title: "Send the agenda", assigneeId: kim },
    });
    await request("POST", `/api/v1/meetings/logs/${last}/tasks`, {
      userId: kim,
      body: { title: "Ask Lea", assigneeId: kim },
    });
    await request("PATCH", "/api/v1/projects/tasks/T-2", { userId: kim, body: { status: "done" } });

    expect((await overview(lea)).today).toEqual([
      {
        eventId: "lea-weekly_20261210",
        title: "Weekly sync",
        start: "2026-12-10T13:00:00Z",
        previous: { id: last, startsAt: "2026-12-03T13:00:00.000Z" },
        openTasks: 1,
      },
    ]);
    // While Projects is off, nothing says a task is done: the overview counts both, like the log.
    await enableModule(db, "projects", false);
    expect((await overview(lea)).today).toMatchObject([{ openTasks: 2 }]);
    await enableModule(db, "projects", true);
    const today = await logOf(lea, "lea-weekly_20261210");
    expect((await read(lea, today)).previous).toMatchObject({
      id: last,
      tasks: [
        { title: "Send the agenda", assignee: { id: kim, name: "Kim" }, taskNumber: null, done: false },
      ],
    });

    // A task in a project that is done is no longer open, as on My tasks.
    const input = { name: "Weekly", status: "active", ownerId: kim, memberIds: [], links: [] };
    const project = await request("POST", "/api/v1/projects", { userId: kim, body: input });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const moved = await request("POST", "/api/v1/projects/tasks/T-1/move", {
      userId: kim,
      body: { projectId: project.body.id },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await overview(lea)).today).toMatchObject([{ openTasks: 1 }]);
    const finished = await request("PUT", `/api/v1/projects/P-${project.body.number}`, {
      userId: kim,
      body: { ...input, status: "done" },
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect((await request("GET", "/api/v1/projects/my-tasks", { userId: kim })).body.items).toEqual([]);
    expect((await overview(lea)).today).toEqual([]);
    expect((await read(lea, today)).previous).toMatchObject({ id: last, tasks: [] });
    expect((await read(kim, last)).tasks).toMatchObject([{ done: true }, { done: true }]);
  });

  it("suggests decisions and tasks from the notes with the AI model; people confirm each", async () => {
    const id = await logOf(kim, "kim-budget");
    await write(kim, id, "Venue: smaller one. Lea books it by 15 December. Anna sends the quote.");
    await request("PUT", `/api/v1/meetings/logs/${id}/transcript`, {
      userId: kim,
      body: { transcript: "Anna Partner: Our quote is confidential.", updatedAt: null },
    });
    expect((await request("POST", `/api/v1/meetings/logs/${id}/suggestions`, { userId: kim })).status).toBe(
      404,
    );

    const saved = await request("PUT", "/api/v1/ai", {
      userId: ada,
      body: { kind: "mistral", model: "mistral-large-latest", apiKey: "sk-test-1234abcd" },
    });
    expect(saved.status).toBe(200);
    const calls: JsonRequest[] = [];
    const client: AiClient = {
      chatJson: async (input) => {
        calls.push(input);
        return {
          text: JSON.stringify({
            decisions: ["We take the smaller venue."],
            tasks: [
              { title: "Book the venue", assignee: "Lea", due: "2026-12-15" },
              { title: "Send the quote", assignee: "Anna Partner", due: "soon" },
            ],
          }),
          inputTokens: 100,
          outputTokens: 20,
          refused: false,
        };
      },
    };
    setAiClientFactoryForTests(() => client);
    expect((await read(kim, id)).canSuggest).toBe(true);
    expect((await read(ola, id)).canSuggest).toBe(false);
    expect((await request("POST", `/api/v1/meetings/logs/${id}/suggestions`, { userId: ola })).status).toBe(
      403,
    );

    const suggested = await request("POST", `/api/v1/meetings/logs/${id}/suggestions`, { userId: kim });
    expect(suggested.status, JSON.stringify(suggested.body)).toBe(200);
    expect(suggested.body).toEqual({
      decisions: ["We take the smaller venue."],
      tasks: [
        { title: "Book the venue", assigneeId: lea, dueDate: "2026-12-15" },
        { title: "Send the quote", assigneeId: null, dueDate: null },
      ],
    });
    // The model sees the notes and the Hub's people; people from outside only as a count.
    expect(calls[0]!.prompt).toContain("Lea books it by 15 December");
    expect(calls[0]!.prompt).toContain('"people":["Kim","Lea"]');
    expect(calls[0]!.prompt).toContain("1 more (external)");
    expect(calls[0]!.prompt).not.toContain("partner.example.net");
    // The transcript stays out: it names people from outside.
    expect(calls[0]!.prompt).not.toContain("confidential");
    // Nothing was added.
    expect((await read(kim, id)).tasks).toEqual([]);
  });
});

describe("logs written by hand", () => {
  it("are written by the person and the people they name", async () => {
    const bad = await request("POST", "/api/v1/meetings/logs", {
      userId: kim,
      body: { title: "Call", startsAt: "2026-12-10T11:00:00Z", endsAt: "2026-12-10T10:00:00Z" },
    });
    expect(bad.status).toBe(422);
    const created = await request("POST", "/api/v1/meetings/logs", {
      userId: kim,
      body: {
        title: "Phone call with Lea",
        startsAt: "2026-12-10T11:00:00Z",
        endsAt: "2026-12-10T11:15:00Z",
        attendeeIds: [lea],
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const log = await read(lea, created.body.id);
    expect(log).toMatchObject({ fromCalendar: false, canEdit: true, title: "Phone call with Lea" });
    expect(log.attendees.map((attendee: { name: string }) => attendee.name)).toEqual(["Kim", "Lea"]);
    expect((await read(ola, created.body.id)).canEdit).toBe(false);
    await request("POST", `/api/v1/meetings/logs/${created.body.id}/decisions`, {
      userId: lea,
      body: { text: "Lea takes over the newsletter." },
    });
    const list = (await request("GET", "/api/v1/meetings/logs", { userId: ola })).body;
    expect(list).toMatchObject({
      items: [{ title: "Phone call with Lea", attendees: 2, decisions: 1, tasks: 0 }],
      more: false,
    });
  });
});

describe("search, settings and the module", () => {
  it("puts written logs in search for every member", async () => {
    const id = await logOf(kim, "kim-budget");
    const sources = new Map([["meetings", meetingsKnowledge]]);
    const search = async (q: string) =>
      (await request("GET", `/api/v1/search?q=${encodeURIComponent(q)}`, { userId: ola })).body.items as {
        path: string;
        type: string;
      }[];
    await indexKnowledge(db, sources, new AbortController().signal);
    expect(await search("Budget")).toEqual([]);
    await write(kim, id, "The marquee is too expensive.");
    await request("PUT", `/api/v1/meetings/logs/${id}/transcript`, {
      userId: kim,
      body: { transcript: "Kim: What about a pavilion?", updatedAt: null },
    });
    await indexKnowledge(db, sources, new AbortController().signal);
    expect((await search("marquee")).map((hit) => [hit.type, hit.path])).toEqual([
      ["meeting", `/meetings/${id}`],
    ]);
    // The transcript stays out of search.
    expect(await search("pavilion")).toEqual([]);
  });

  it("lets admins set the organization's domains and how long logs are kept", async () => {
    expect((await request("GET", "/api/v1/meetings/settings", { userId: kim })).status).toBe(403);
    expect((await request("GET", "/api/v1/meetings/settings", { userId: ada })).body).toEqual({
      internalDomains: [],
      retentionMonths: null,
      peopleDomains: ["example.org"],
    });
    const saved = await request("PUT", "/api/v1/meetings/settings", {
      userId: ada,
      body: { internalDomains: ["Example.org", "partner.example.net"], retentionMonths: 1 },
    });
    expect(saved.body).toMatchObject({
      internalDomains: ["example.org", "partner.example.net"],
      retentionMonths: 1,
    });
    const id = await logOf(kim, "kim-budget");
    expect((await read(kim, id)).attendees).toContainEqual(
      expect.objectContaining({ email: "anna@partner.example.net", internal: true }),
    );

    const old = await request("POST", "/api/v1/meetings/logs", {
      userId: kim,
      body: { title: "Old call", startsAt: "2026-10-01T09:00:00Z", endsAt: "2026-10-01T09:30:00Z" },
    });
    expect(await deleteOldLogs(db, 1)).toBe(1);
    expect(await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.id, old.body.id))).toEqual(
      [],
    );
    expect((await read(kim, id)).title).toBe("Budget review");
  });

  it("is gone while an admin has it turned off", async () => {
    await enableModule(db, "meetings", false);
    expect((await request("GET", "/api/v1/meetings/overview", { userId: kim })).status).toBe(404);
    await enableModule(db, "meetings", true);
    expect((await request("GET", "/api/v1/meetings/overview", { userId: kim })).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// AI apps (MCP)
// ---------------------------------------------------------------------------

const MCP_HEADERS = { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
let sequence = 0;

async function connectApp(userId: string, name: string) {
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: `hub_client_${name}`,
      registration: "dynamic",
      name,
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    })
    .returning();
  const [grant] = await db
    .insert(oauthGrants)
    .values({ clientId: client!.id, userId, redirectUri: "https://claude.ai/api/mcp/auth_callback" })
    .returning();
  const access = await issueCredential(db, {
    kind: "oauth_access",
    name,
    userId,
    grantId: grant!.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return access.secret;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read results loosely
async function tool(token: string, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const response = await request("POST", "/mcp", {
    token,
    body: { jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name, arguments: args } },
    headers: MCP_HEADERS,
  });
  expect(response.status).toBe(200);
  return response.body.result;
}

describe("AI apps", () => {
  it("draft notes that wait for the meeting's people, and read logs", async () => {
    const token = await connectApp(kim, "Claude");
    const toLog = await tool(token, "list_meetings_to_log");
    expect(toLog.structuredContent).toMatchObject({
      calendar: "ok",
      meetings: [{ event_id: "kim-budget", title: "Budget review", log_id: null }],
    });

    const drafted = await tool(token, "draft_meeting_notes", {
      event_id: "kim-budget",
      text: "Summary from the note-taker: smaller venue.",
    });
    expect(drafted.isError).toBeFalsy();
    const id = drafted.structuredContent.log_id as string;
    expect((await overview(lea)).toLog).toMatchObject([{ eventId: "lea-budget", logId: id, draft: true }]);

    const forLea = await read(lea, id);
    expect(forLea.drafts).toEqual([
      {
        id: expect.any(String),
        app: "Claude",
        author: { id: kim, name: "Kim" },
        text: "Summary from the note-taker: smaller venue.",
        createdAt: expect.any(String),
      },
    ]);
    expect((await read(ola, id)).drafts).toEqual([]);
    const used = await request("POST", `/api/v1/meetings/logs/${id}/drafts/${forLea.drafts[0].id}/use`, {
      userId: lea,
    });
    expect(used.status).toBe(204);
    expect(await read(lea, id)).toMatchObject({
      notes: "Summary from the note-taker: smaller venue.",
      drafts: [],
    });
    expect((await overview(kim)).toLog).toEqual([]);

    // Ola's app reads the log but may not draft into it.
    const olaToken = await connectApp(ola, "Le Chat");
    const opened = (await tool(olaToken, "get_meeting_log", { log: id })).structuredContent;
    expect(opened).toMatchObject({
      title: "Budget review",
      notes: "Summary from the note-taker: smaller venue.",
      has_transcript: false,
      can_draft: false,
    });
    expect(opened).not.toHaveProperty("transcript");
    await request("PUT", `/api/v1/meetings/logs/${id}/transcript`, {
      userId: kim,
      body: { transcript: "Kim: Smaller venue.", updatedAt: null },
    });
    expect(
      (await tool(olaToken, "get_meeting_log", { log: id, transcript: true })).structuredContent,
    ).toMatchObject({ has_transcript: true, transcript: "Kim: Smaller venue." });
    expect(
      (await tool(olaToken, "list_meeting_logs", { query: "venue" })).structuredContent.logs,
    ).toMatchObject([{ id, title: "Budget review" }]);
    const refused = await tool(olaToken, "draft_meeting_notes", { log: id, text: "Hello" });
    expect(refused.isError).toBe(true);
  });
});
