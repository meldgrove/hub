import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../db/client";
import { connectionRequests, connections } from "./schema";
import { decisionInputSchema } from "@hub/shared/api/logbook";
import { teams, users, userTeams } from "../../db/schema";
import { indexKnowledge } from "../../knowledge/indexer";
import { handbookModule } from "../handbook";
import { logbookModule } from "../logbook";
import { logDecision } from "../logbook/entries";
import { createPage, createSpace } from "../../test/handbook";
import { resetConfigForTests } from "../../config";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { saveConnection } from "./store";
import { GOOGLE_SCOPES } from "./google";
import { AiError, saveAiSettings, setAiClientFactoryForTests, type JsonRequest } from "../../ai";
import { enableModule } from "../../core/modules";
import { savePreferences } from "../brief/store";
import { settleBriefs } from "../brief/write";
import { createUser, request, resetDatabase } from "../../test/helpers";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

type Call = { url: URL; init: RequestInit | undefined; body: string };
type Handler = (call: Call) => Response | Promise<Response>;

/** Stands in for Google and Notion: answers by URL prefix and records each call. */
function fakeProviders(handlers: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body =
      typeof init?.body === "string"
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : "";
    const call = { url, init, body };
    calls.push(call);
    const key = Object.keys(handlers)
      .filter((prefix) => `${url.origin}${url.pathname}`.startsWith(prefix))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) throw new Error(`Unexpected request to ${url.origin}${url.pathname}`);
    return handlers[key]!(call);
  });
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const idToken = (claims: Record<string, unknown>) =>
  ["{}", JSON.stringify(claims), "signature"]
    .map((part) => Buffer.from(part).toString("base64url"))
    .join(".");

const ALL_SCOPES = ["openid", "email", ...Object.values(GOOGLE_SCOPES)];

async function connectGoogle(
  userId: string,
  options: {
    expiresAt?: Date | null;
    scopes?: string[];
    accessToken?: string;
    refreshToken?: string | null;
  } = {},
) {
  await saveConnection(getDb(), {
    userId,
    provider: "google",
    accountId: "google-subject",
    accountName: "ada@example.org",
    tokens: {
      accessToken: options.accessToken ?? "access-1",
      refreshToken: options.refreshToken === undefined ? "refresh-1" : options.refreshToken,
      expiresAt: options.expiresAt === undefined ? new Date(Date.now() + 3600_000) : options.expiresAt,
      scopes: options.scopes ?? ALL_SCOPES,
    },
  });
}

const connectionOf = async (userId: string, provider = "google") =>
  (await getDb().select().from(connections).where(eq(connections.userId, userId))).find(
    (row) => row.provider === provider,
  );

beforeEach(async () => {
  await resetDatabase();
  process.env.GOOGLE_CLIENT_ID = "google-client";
  process.env.GOOGLE_CLIENT_SECRET = "google-secret";
  process.env.NOTION_CLIENT_ID = "notion-client";
  process.env.NOTION_CLIENT_SECRET = "notion-secret";
  resetConfigForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "NOTION_CLIENT_ID",
    "NOTION_CLIENT_SECRET",
  ]) {
    delete process.env[name];
  }
  resetConfigForTests();
});

describe("connecting accounts", () => {
  it("lists the providers and whether this installation offers them", async () => {
    delete process.env.NOTION_CLIENT_ID;
    delete process.env.NOTION_CLIENT_SECRET;
    resetConfigForTests();
    const user = await createUser("member");
    const answer = await request("GET", "/api/v1/connections", { userId: user.id });
    expect(answer.status).toBe(200);
    expect(answer.body.items).toEqual([
      { provider: "google", available: true, status: null, account: null, missing: [], connectedAt: null },
      { provider: "notion", available: false, status: null, account: null, missing: [], connectedAt: null },
    ]);
    expect((await request("POST", "/api/v1/connections/notion/start", { userId: user.id })).status).toBe(409);
    expect((await request("GET", "/api/v1/connections")).status).toBe(401);
  });

  it("connects Google with PKCE, stores the tokens encrypted, and only for the person who started", async () => {
    const ada = await createUser("member", { email: "ada@example.org" });
    const oscar = await createUser("member");
    const start = await request("POST", "/api/v1/connections/google/start", { userId: ada.id });
    expect(start.status).toBe(200);
    const consent = new URL(start.body.url);
    expect(consent.origin).toBe("https://accounts.google.com");
    expect(consent.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/v1/connections/google/callback",
    );
    expect(consent.searchParams.get("access_type")).toBe("offline");
    expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
    expect(consent.searchParams.get("scope")).toContain(GOOGLE_SCOPES.email);
    const state = consent.searchParams.get("state")!;

    const calls = fakeProviders({
      "https://oauth2.googleapis.com/token": () =>
        json({
          access_token: "access-new",
          refresh_token: "refresh-new",
          expires_in: 3600,
          scope: ALL_SCOPES.join(" "),
          id_token: idToken({ sub: "google-subject", email: "ada@example.org" }),
        }),
    });
    // Someone else cannot finish Ada's attempt, and it is gone afterwards.
    const stolen = await request("GET", `/api/v1/connections/google/callback?state=${state}&code=c1`, {
      userId: oscar.id,
    });
    expect(stolen.status).toBe(302);
    expect(stolen.headers.get("location")).toBe("/settings?provider=google&connection=failed");
    expect(calls).toHaveLength(0);
    expect(await connectionOf(oscar.id)).toBeUndefined();

    const again = await request("POST", "/api/v1/connections/google/start", { userId: ada.id });
    const state2 = new URL(again.body.url).searchParams.get("state")!;
    const done = await request("GET", `/api/v1/connections/google/callback?state=${state2}&code=c2`, {
      userId: ada.id,
    });
    expect(done.headers.get("location")).toBe("/settings?provider=google&connection=connected");
    const exchange = new URLSearchParams(calls[0]!.body);
    expect(exchange.get("code")).toBe("c2");
    expect(exchange.get("code_verifier")).toMatch(/^[\w-]{43}$/);

    const row = await connectionOf(ada.id);
    expect(row).toMatchObject({
      accountName: "ada@example.org",
      accountId: "google-subject",
      status: "active",
    });
    expect(row!.accessToken).not.toContain("access-new");
    expect(decryptSecret(row!.accessToken)).toBe("access-new");
    expect(decryptSecret(row!.refreshToken!)).toBe("refresh-new");

    // Used once.
    const replay = await request("GET", `/api/v1/connections/google/callback?state=${state2}&code=c3`, {
      userId: ada.id,
    });
    expect(replay.headers.get("location")).toBe("/settings?provider=google&connection=failed");
    expect(calls).toHaveLength(1);

    const list = await request("GET", "/api/v1/connections", { userId: ada.id });
    expect(list.body.items[0]).toMatchObject({
      status: "connected",
      account: "ada@example.org",
      missing: [],
    });
    // Tokens never leave the server.
    expect(JSON.stringify(list.body)).not.toContain("access-new");
  });

  it("ends on My settings when the person declines, or the attempt expired", async () => {
    const user = await createUser("member");
    const start = await request("POST", "/api/v1/connections/google/start", { userId: user.id });
    const state = new URL(start.body.url).searchParams.get("state")!;
    const declined = await request(
      "GET",
      `/api/v1/connections/google/callback?state=${state}&error=access_denied`,
      {
        userId: user.id,
      },
    );
    expect(declined.headers.get("location")).toBe("/settings?provider=google&connection=cancelled");

    const late = await request("POST", "/api/v1/connections/google/start", { userId: user.id });
    const lateState = new URL(late.body.url).searchParams.get("state")!;
    await getDb()
      .update(connectionRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(connectionRequests.state, lateState));
    const expired = await request("GET", `/api/v1/connections/google/callback?state=${lateState}&code=c`, {
      userId: user.id,
    });
    expect(expired.headers.get("location")).toBe("/settings?provider=google&connection=failed");
  });

  it("shows permissions the person did not grant", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id, { scopes: ["openid", "email", GOOGLE_SCOPES.calendar] });
    const list = await request("GET", "/api/v1/connections", { userId: user.id });
    expect(list.body.items[0]).toMatchObject({ status: "connected", missing: ["email"] });
    const settings = await request("GET", "/api/v1/brief/settings", { userId: user.id });
    expect(settings.body.sourceStates).toMatchObject({
      calendar: "ok",
      gmail: "missing_permission",
      notion: "not_connected",
    });
    const emails = await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(emails.body).toEqual({ state: "missing_permission", items: [], pickedBy: "gmail" });
  });

  it("connects Notion with the person's workspace", async () => {
    const user = await createUser("member");
    const start = await request("POST", "/api/v1/connections/notion/start", { userId: user.id });
    const consent = new URL(start.body.url);
    expect(consent.origin + consent.pathname).toBe("https://api.notion.com/v1/oauth/authorize");
    expect(consent.searchParams.get("owner")).toBe("user");
    const calls = fakeProviders({
      "https://api.notion.com/v1/oauth/token": () =>
        json({
          access_token: "notion-access",
          refresh_token: "notion-refresh",
          workspace_id: "ws-1",
          workspace_name: "Example Org",
          owner: { type: "user", user: { id: "notion-user-1" } },
        }),
    });
    const state = consent.searchParams.get("state")!;
    const done = await request("GET", `/api/v1/connections/notion/callback?state=${state}&code=n1`, {
      userId: user.id,
    });
    expect(done.headers.get("location")).toBe("/settings?provider=notion&connection=connected");
    expect(calls[0]!.init?.headers).toMatchObject({
      authorization: `Basic ${Buffer.from("notion-client:notion-secret").toString("base64")}`,
    });
    expect(await connectionOf(user.id, "notion")).toMatchObject({
      accountId: "notion-user-1",
      accountName: "Example Org",
      details: { workspaceId: "ws-1", taskSources: [] },
    });
  });

  it("disconnects and revokes the Google token", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    const calls = fakeProviders({
      "https://oauth2.googleapis.com/revoke": () => new Response(null, { status: 200 }),
    });
    expect((await request("DELETE", "/api/v1/connections/google", { userId: user.id })).status).toBe(204);
    expect(new URLSearchParams(calls[0]!.body).get("token")).toBe("refresh-1");
    expect(await connectionOf(user.id)).toBeUndefined();
    expect((await request("DELETE", "/api/v1/connections/google", { userId: user.id })).status).toBe(404);
  });

  it("disconnects and revokes the Notion token, even when Notion fails", async () => {
    const user = await createUser("member");
    const connectNotion = () =>
      saveConnection(getDb(), {
        userId: user.id,
        provider: "notion",
        accountId: "notion-user-1",
        accountName: "Example Org",
        tokens: { accessToken: "notion-access", refreshToken: "notion-refresh", expiresAt: null, scopes: [] },
        details: {},
      });
    await connectNotion();
    let status = 200;
    const calls = fakeProviders({
      "https://api.notion.com/v1/oauth/revoke": () => json({ request_id: "r1" }, status),
    });
    expect((await request("DELETE", "/api/v1/connections/notion", { userId: user.id })).status).toBe(204);
    expect(JSON.parse(calls[0]!.body)).toEqual({ token: "notion-access" });
    expect(new Headers(calls[0]!.init?.headers).get("authorization")).toMatch(/^Basic /);
    expect(await connectionOf(user.id, "notion")).toBeUndefined();

    await connectNotion();
    status = 500;
    expect((await request("DELETE", "/api/v1/connections/notion", { userId: user.id })).status).toBe(204);
    expect(await connectionOf(user.id, "notion")).toBeUndefined();
  });

  it("removes connections with the person", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    await getDb().delete(users).where(eq(users.id, user.id));
    expect(await getDb().select().from(connections)).toHaveLength(0);
  });
});

describe("the overview from the person's accounts", () => {
  const event = (overrides: Record<string, unknown>) => ({
    id: "e1",
    status: "confirmed",
    summary: "Planning",
    start: { dateTime: "2026-12-10T10:00:00+01:00" },
    end: { dateTime: "2026-12-10T11:00:00+01:00" },
    eventType: "default",
    ...overrides,
  });

  it("says why there is nothing: not set up, not connected", async () => {
    const user = await createUser("member");
    expect((await request("GET", "/api/v1/overview/meetings", { userId: user.id })).body).toEqual({
      state: "not_connected",
      items: [],
    });
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    resetConfigForTests();
    expect((await request("GET", "/api/v1/overview/emails", { userId: user.id })).body).toEqual({
      state: "unavailable",
      items: [],
      pickedBy: "gmail",
    });
    expect((await request("GET", "/api/v1/overview/tasks", { userId: user.id })).body).toEqual({
      state: "not_connected",
      items: [],
      sources: 0,
    });
  });

  it("reads today's meetings in the person's time zone, without declined ones and non-meetings", async () => {
    const user = await createUser("member");
    await getDb().update(users).set({ timeZone: "Europe/Berlin" }).where(eq(users.id, user.id));
    await connectGoogle(user.id);
    const calls = fakeProviders({
      "https://www.googleapis.com/calendar/v3/calendars/primary/events": () =>
        json({
          items: [
            event({
              id: "a",
              hangoutLink: "https://meet.google.com/abc",
              htmlLink: "https://calendar.google.com/event?eid=a",
              attendees: [
                { email: "me@example.org", self: true, responseStatus: "needsAction" },
                { email: "ada@example.org", responseStatus: "accepted" },
                { email: "room-1@resource.calendar.google.com", resource: true, responseStatus: "accepted" },
              ],
            }),
            // Only a room besides the person: not a meeting with others.
            event({
              id: "room",
              attendees: [
                { email: "me@example.org", self: true, responseStatus: "accepted" },
                { email: "room-1@resource.calendar.google.com", resource: true, responseStatus: "accepted" },
              ],
            }),
            event({ id: "declined", attendees: [{ self: true, responseStatus: "declined" }] }),
            event({ id: "cancelled", status: "cancelled" }),
            event({ id: "location", eventType: "workingLocation" }),
            event({
              id: "allday",
              summary: undefined,
              start: { date: "2026-12-10" },
              end: { date: "2026-12-11" },
            }),
            event({ id: "bad-link", hangoutLink: "javascript:alert(1)" }),
          ],
        }),
    });
    const answer = await request("GET", "/api/v1/overview/meetings", { userId: user.id });
    expect(answer.status).toBe(200);
    expect(answer.body.state).toBe("ok");
    expect(answer.body.items.map((item: { id: string }) => item.id)).toEqual([
      "a",
      "room",
      "allday",
      "bad-link",
    ]);
    expect(answer.body.items[0]).toEqual({
      id: "a",
      title: expect.any(String),
      start: expect.any(String),
      end: expect.any(String),
      allDay: false,
      location: null,
      joinUrl: "https://meet.google.com/abc",
      url: "https://calendar.google.com/event?eid=a",
      attendees: 2,
      withOthers: true,
      response: "needsAction",
    });
    expect(answer.body.items[1]).toMatchObject({ attendees: 1, withOthers: false, response: "accepted" });
    expect(answer.body.items[2]).toMatchObject({ title: null, allDay: true, withOthers: false });
    expect(answer.body.items[3].joinUrl).toBeNull();
    const query = calls[0]!.url.searchParams;
    expect(calls[0]!.init?.headers).toMatchObject({ authorization: "Bearer access-1" });
    expect(query.get("timeZone")).toBe("Europe/Berlin");
    // A whole day in Berlin, starting at local midnight.
    expect(query.get("timeMin")).toMatch(/T23:00:00\.000Z$/);
    expect(new Date(query.get("timeMax")!).getTime() - new Date(query.get("timeMin")!).getTime()).toBe(
      24 * 3600_000,
    );
  });

  it("only marks a day complete if the calendar covers it without hidden time blocks", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    const answers = [
      { items: [] },
      { items: [], nextPageToken: "more" },
      { items: [event({ eventType: "focusTime" })] },
      { items: [event({ eventType: "outOfOffice" })] },
    ];
    const calls = fakeProviders({ "https://www.googleapis.com/calendar/v3/": () => json(answers.shift()) });
    const readDay = async () => (await request("GET", "/api/v1/overview/meetings", { userId: user.id })).body;
    expect(await readDay()).toMatchObject({
      state: "ok",
      items: [],
      completeDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(calls[0]!.url.searchParams.get("fields")).toContain("nextPageToken");
    for (let i = 0; i < 3; i++) expect(await readDay()).toEqual({ state: "ok", items: [] });
  });

  it("refreshes an expired token first, and a rejected one once", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id, { expiresAt: new Date(Date.now() - 1000) });
    let accepted = "access-2";
    const calls = fakeProviders({
      "https://oauth2.googleapis.com/token": (call) => {
        const token = new URLSearchParams(call.body);
        expect(token.get("grant_type")).toBe("refresh_token");
        expect(token.get("refresh_token")).toBe("refresh-1");
        return json({ access_token: accepted, expires_in: 3600 });
      },
      "https://www.googleapis.com/calendar/v3/": (call) =>
        (call.init?.headers as Record<string, string> | undefined)?.authorization === `Bearer ${accepted}`
          ? json({ items: [] })
          : json({ error: { code: 401 } }, 401),
    });
    expect((await request("GET", "/api/v1/overview/meetings", { userId: user.id })).body.state).toBe("ok");
    expect(calls.map((call) => call.url.hostname)).toEqual(["oauth2.googleapis.com", "www.googleapis.com"]);
    const row = await connectionOf(user.id);
    expect(decryptSecret(row!.accessToken)).toBe("access-2");
    expect(decryptSecret(row!.refreshToken!)).toBe("refresh-1");

    // Google rejects the stored token: one refresh, then the call again.
    accepted = "access-3";
    calls.length = 0;
    expect((await request("GET", "/api/v1/overview/meetings", { userId: user.id })).body.state).toBe("ok");
    expect(calls.map((call) => call.url.hostname)).toEqual([
      "www.googleapis.com",
      "oauth2.googleapis.com",
      "www.googleapis.com",
    ]);
  });

  it("leaves the database free for everyone while Google does not answer a refresh", async () => {
    const people = await Promise.all([1, 2, 3].map(() => createUser("member")));
    for (const person of people) await connectGoogle(person.id, { expiresAt: new Date(Date.now() - 1000) });
    const hanging = Promise.withResolvers<void>();
    const calls = fakeProviders({
      "https://oauth2.googleapis.com/token": async () => {
        await hanging.promise;
        return json({ access_token: "access-2", expires_in: 3600 });
      },
      "https://www.googleapis.com/calendar/v3/": () => json({ items: [] }),
    });
    const reads = people.flatMap((person) =>
      Array.from({ length: 4 }, () => request("GET", "/api/v1/overview/meetings", { userId: person.id })),
    );
    await vi.waitFor(() => expect(calls).toHaveLength(people.length));
    const free = await Promise.race([
      Promise.all(Array.from({ length: 10 }, () => getDb().execute(sql`select pg_sleep(0.05)`))).then(
        () => true,
      ),
      new Promise((resolve) => setTimeout(resolve, 2000, false)),
    ]);
    hanging.resolve();
    expect((await Promise.all(reads)).map((answer) => answer.body.state)).toEqual(Array(12).fill("ok"));
    expect(free).toBe(true);
    // One exchange per person, whatever the number of waiting requests.
    expect(calls.filter((call) => call.url.pathname === "/token")).toHaveLength(people.length);
  });

  it("waits for another process that refreshes the token and uses its result", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id, { expiresAt: new Date(Date.now() - 1000) });
    const calls = fakeProviders({
      "https://www.googleapis.com/calendar/v3/": (call) =>
        (call.init?.headers as Record<string, string> | undefined)?.authorization === "Bearer access-2"
          ? json({ items: [] })
          : json({ error: { code: 401 } }, 401),
    });
    const lease = (until: Date | null) =>
      getDb().update(connections).set({ refreshingUntil: until }).where(eq(connections.userId, user.id));
    await lease(new Date(Date.now() + 15_000));
    const read = request("GET", "/api/v1/overview/meetings", { userId: user.id });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toHaveLength(0);
    await getDb()
      .update(connections)
      .set({
        accessToken: encryptSecret("access-2"),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        refreshingUntil: null,
      })
      .where(eq(connections.userId, user.id));
    expect((await read).body.state).toBe("ok");
    expect(calls).toHaveLength(1);
  });

  it("takes over a refresh whose process died", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id, { expiresAt: new Date(Date.now() - 1000) });
    await getDb()
      .update(connections)
      .set({ refreshingUntil: new Date(Date.now() - 1000) });
    fakeProviders({
      "https://oauth2.googleapis.com/token": () => json({ access_token: "access-2", expires_in: 3600 }),
      "https://www.googleapis.com/calendar/v3/": () => json({ items: [] }),
    });
    expect((await request("GET", "/api/v1/overview/meetings", { userId: user.id })).body.state).toBe("ok");
    expect((await connectionOf(user.id))!.refreshingUntil).toBeNull();
  });

  it("keeps an account that was connected again during a refresh, and drops one that was disconnected", async () => {
    const user = await createUser("member");
    const refresh = async (meanwhile: () => Promise<unknown>, answer: Response) => {
      await connectGoogle(user.id, { expiresAt: new Date(Date.now() - 1000) });
      const asked = Promise.withResolvers<void>();
      const hanging = Promise.withResolvers<Response>();
      fakeProviders({
        "https://oauth2.googleapis.com/token": () => {
          asked.resolve();
          return hanging.promise;
        },
        "https://oauth2.googleapis.com/revoke": () => new Response(null, { status: 200 }),
        "https://www.googleapis.com/calendar/v3/": () => json({ items: [] }),
      });
      const read = request("GET", "/api/v1/overview/meetings", { userId: user.id });
      await asked.promise;
      await meanwhile();
      hanging.resolve(answer);
      return (await read).body.state;
    };
    const late = () => json({ access_token: "late", expires_in: 3600 });
    const ended = () => json({ error: "invalid_grant" }, 400);
    const again = { accessToken: "access-new", refreshToken: "refresh-new" };
    for (const answer of [late(), ended()]) {
      expect(await refresh(() => connectGoogle(user.id, again), answer)).toBe("ok");
      const row = await connectionOf(user.id);
      expect(decryptSecret(row!.refreshToken!)).toBe("refresh-new");
      expect(decryptSecret(row!.accessToken)).toBe("access-new");
      expect(row!.status).toBe("active");
    }

    const disconnect = () => request("DELETE", "/api/v1/connections/google", { userId: user.id });
    expect(await refresh(disconnect, late())).toBe("reconnect");
    expect(await connectionOf(user.id)).toBeUndefined();
  });

  it("asks for connecting again only while the refused token is the stored one", async () => {
    const user = await createUser("member");
    const refused = async (meanwhile: () => Promise<unknown>) => {
      await connectGoogle(user.id);
      fakeProviders({
        "https://oauth2.googleapis.com/token": () => json({ access_token: "access-2", expires_in: 3600 }),
        "https://www.googleapis.com/calendar/v3/": async (call) => {
          const headers = call.init?.headers as Record<string, string> | undefined;
          if (headers?.authorization === "Bearer access-2") await meanwhile();
          return json({ error: { code: 401 } }, 401);
        },
      });
      await request("GET", "/api/v1/overview/meetings", { userId: user.id });
      return (await connectionOf(user.id))!.status;
    };
    expect(await refused(() => connectGoogle(user.id, { accessToken: "access-new" }))).toBe("active");
    expect(await refused(async () => undefined)).toBe("reconnect");
  });

  it("asks the person to connect again when Google ended the access", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id, { expiresAt: new Date(Date.now() - 1000) });
    fakeProviders({ "https://oauth2.googleapis.com/token": () => json({ error: "invalid_grant" }, 400) });
    expect((await request("GET", "/api/v1/overview/meetings", { userId: user.id })).body).toEqual({
      state: "reconnect",
      items: [],
    });
    expect((await connectionOf(user.id))!.status).toBe("reconnect");
    const list = await request("GET", "/api/v1/connections", { userId: user.id });
    expect(list.body.items[0].status).toBe("reconnect");
  });

  it("answers 502 when Google fails, without its answer", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    fakeProviders({ "https://www.googleapis.com/calendar/v3/": () => json({ error: "secret detail" }, 500) });
    const answer = await request("GET", "/api/v1/overview/meetings", { userId: user.id });
    expect(answer.status).toBe(502);
    expect(answer.body.error).toEqual({
      code: "provider_unavailable",
      message: "Google is not answering. Try again later.",
    });
  });

  it("lists important emails from people, newest first, without newsletters", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    const headers = (from: string, subject: string, extra: { name: string; value: string }[] = []) => ({
      headers: [{ name: "From", value: from }, { name: "Subject", value: subject }, ...extra],
    });
    const messages: Record<string, unknown> = {
      m1: {
        id: "m1",
        threadId: "t1",
        labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
        snippet: "Can we &amp; you meet?",
        internalDate: "1765360000000",
        payload: headers('"Ada L" <ada@example.org>', "Budget"),
      },
      m2: {
        id: "m2",
        threadId: "t2",
        labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
        snippet: "Sale",
        internalDate: "1765370000000",
        payload: headers("Shop <news@example.org>", "Sale", [
          { name: "List-Unsubscribe", value: "<mailto:x@example.org>" },
        ]),
      },
      m3: {
        id: "m3",
        threadId: "t3",
        labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
        snippet: "Hi",
        internalDate: "1765380000000",
        payload: headers("oscar@example.org", "Lunch"),
      },
      m4: {
        id: "m4",
        threadId: "t4",
        labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
        snippet: "Build",
        internalDate: "1765390000000",
        payload: headers("CI <no-reply@example.org>", "Build failed"),
      },
    };
    const calls = fakeProviders({
      "https://gmail.googleapis.com/gmail/v1/users/me/messages": (call) => {
        const id = call.url.pathname.split("/").pop()!;
        return id === "messages"
          ? json({ messages: Object.keys(messages).map((key) => ({ id: key })) })
          : json(messages[id]);
      },
    });
    const answer = await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(answer.body.state).toBe("ok");
    expect(answer.body.items).toEqual([
      expect.objectContaining({
        id: "m3",
        from: { name: null, email: "oscar@example.org" },
        subject: "Lunch",
      }),
      expect.objectContaining({
        id: "m1",
        from: { name: "Ada L", email: "ada@example.org" },
        preview: "Can we & you meet?",
        url: "https://mail.google.com/mail/?authuser=ada%40example.org#all/t1",
      }),
    ]);
    expect(answer.body.pickedBy).toBe("gmail");
    expect(calls[0]!.url.searchParams.get("q")).toContain("in:inbox");
    expect(calls[0]!.url.searchParams.get("q")).toContain("is:important");
    expect(calls[1]!.url.searchParams.get("format")).toBe("metadata");
  });

  it("shows each inbox conversation once and dismisses only the replies this person has seen", async () => {
    const { id: userId } = await createUser("member");
    const other = await createUser("member");
    await connectGoogle(userId);
    await connectGoogle(other.id);
    const now = Date.now();
    const message = (id: string, threadId: string, minutes: number, sender: string) => ({
      id,
      threadId,
      labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
      internalDate: String(now - minutes * 60_000),
      payload: {
        headers: [
          { name: "Subject", value: "Re: Planning" },
          { name: "From", value: sender + " <sender@example.org>" },
        ],
      },
    });
    const reply = message("m2", "conversation", 5, "Kim");
    const messages = [
      message("m1", "conversation", 20, "Ada"),
      message("m3", "unrelated", 10, "Oscar"),
      reply,
      { ...message("m4", "archived", 1, "Ted"), labelIds: ["UNREAD", "IMPORTANT"] },
      { ...message("m5", "read", 2, "Dan"), labelIds: ["INBOX", "IMPORTANT"] },
    ];
    const calls = fakeProviders({
      "https://gmail.googleapis.com/gmail/v1/users/me/messages": ({ url }) => {
        const id = url.pathname.split("/").pop();
        if (id === "messages")
          return json({ messages: [...messages.map(({ id }) => ({ id })), { id: "gone" }] });
        const found = messages.find((m) => m.id === id);
        return found ? json(found) : json({}, 404);
      },
    });
    const agenda = async (id = userId) => (await request("GET", "/api/v1/agenda/gmail", { userId: id })).body;
    const { items: seen, revision } = await agenda();
    expect(seen).toMatchObject([
      {
        id: "conversation",
        title: "Re: Planning",
        context: "Kim",
        url: expect.stringMatching(/#all\/conversation$/),
      },
      { id: "unrelated", title: "Re: Planning", context: "Oscar" },
    ]);
    const path = "/api/v1/overview/emails/dismiss";
    const body = { threadId: seen[0].id, receivedAt: seen[0].at };
    const check = async () =>
      (await request("GET", "/api/v1/overview/emails/revision", { userId })).body.revision;
    const before = calls.length;
    expect(revision).toEqual(expect.any(String));
    expect(await check()).toBe(revision);
    expect(calls).toHaveLength(before + 1);
    const reads = calls.length;
    expect((await request("POST", path, { body })).status).toBe(401);
    expect((await request("POST", path, { userId, body: { ...body, threadId: "" } })).status).toBe(422);
    expect((await request("POST", path, { userId, body })).status).toBe(204);
    expect(calls).toHaveLength(reads);
    expect(JSON.stringify((await connectionOf(userId))!.details)).not.toMatch(/conversation|Planning|Kim/);
    const dismissed = await check();
    expect(dismissed).not.toBe(revision);
    expect((await agenda()).items).toEqual([seen[1]]);
    expect((await agenda(other.id)).items).toEqual(seen);
    // Older unread mail must not resurface when the dismissed message is read.
    reply.labelIds = ["INBOX"];
    expect((await agenda()).items).toEqual([seen[1]]);
    messages.push(message("m6", "conversation", 1, "Lena"));
    expect(await check()).not.toBe(dismissed);
    expect((await agenda()).items).toMatchObject([{ id: "conversation", context: "Lena" }, seen[1]]);
  });

  it("finds the person's open tasks in the task databases they shared", async () => {
    const user = await createUser("member");
    await saveConnection(getDb(), {
      userId: user.id,
      provider: "notion",
      accountId: "notion-user-1",
      accountName: "Example Org",
      tokens: { accessToken: "notion-access", refreshToken: "notion-refresh", expiresAt: null, scopes: [] },
      details: { taskSources: ["gone-source"] },
    });
    const schema = {
      Name: { id: "title", type: "title" },
      Assignee: { id: "a%3D", type: "people" },
      Reviewer: { id: "r1", type: "people" },
      Status: { id: "s%3A", type: "status" },
      "Due date": { id: "d1", type: "date" },
    };
    const calls = fakeProviders({
      "https://api.notion.com/v1/search": () =>
        json({
          results: [
            {
              object: "data_source",
              id: "tasks-1",
              database_type: "tasks",
              title: [{ plain_text: "Team tasks" }],
              properties: schema,
            },
            { object: "data_source", id: "wiki-1", database_type: "wiki", properties: schema },
          ],
          has_more: false,
        }),
      "https://api.notion.com/v1/data_sources/gone-source": () => json({ code: "object_not_found" }, 404),
      "https://api.notion.com/v1/data_sources/tasks-1/query": () =>
        json({
          results: [
            {
              id: "p1",
              url: "https://www.notion.so/p1",
              properties: {
                Name: {
                  id: "title",
                  type: "title",
                  title: [{ plain_text: "Write " }, { plain_text: "report" }],
                },
                Status: { id: "s%3A", type: "status", status: { name: "In progress" } },
                "Due date": { id: "d1", type: "date", date: { start: "2026-12-12" } },
              },
            },
            {
              id: "p2",
              url: "https://www.notion.so/p2",
              properties: {
                Name: { id: "title", type: "title", title: [{ plain_text: "Book room" }] },
                Status: { id: "s%3A", type: "status", status: { name: "Not started" } },
                "Due date": { id: "d1", type: "date", date: null },
              },
            },
          ],
        }),
    });
    const answer = await request("GET", "/api/v1/overview/tasks", { userId: user.id });
    expect(answer.body).toEqual({
      state: "ok",
      sources: 1,
      items: [
        {
          id: "p1",
          title: "Write report",
          url: "https://www.notion.so/p1",
          status: "In progress",
          due: "2026-12-12",
          source: "Team tasks",
        },
        {
          id: "p2",
          title: "Book room",
          url: "https://www.notion.so/p2",
          status: "Not started",
          due: null,
          source: "Team tasks",
        },
      ],
    });
    const query = calls.find((call) => call.url.pathname.endsWith("/query"))!;
    expect(query.url.search).toBe("?filter_properties=title&filter_properties=s%3A&filter_properties=d1");
    expect(JSON.parse(query.body)).toMatchObject({
      filter: {
        and: [
          { property: "Assignee", people: { contains: "me" } },
          { property: "Status", status: { group_does_not_equal: "Complete" } },
        ],
      },
      sorts: [{ property: "Due date", direction: "ascending" }],
    });
    expect(query.init?.headers).toMatchObject({
      authorization: "Bearer notion-access",
      "notion-version": "2026-12-01",
    });
    expect((await connectionOf(user.id, "notion"))!.details).toEqual({ taskSources: ["tasks-1"] });
  });
});

describe("important emails picked by the AI model", () => {
  const headers = (
    from: string,
    to: string | null,
    subject: string,
    extra: { name: string; value: string }[] = [],
  ) => ({
    headers: [
      { name: "From", value: from },
      ...(to ? [{ name: "To", value: to }] : []),
      { name: "Subject", value: subject },
      ...extra,
    ],
  });
  /** Unread emails: Gmail marked only the lunch important; the sale is a newsletter. */
  const unread: Record<string, unknown> = {
    m1: {
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
      snippet: "See you at noon",
      internalDate: "1765360000000",
      payload: headers("Oscar <oscar@example.org>", "ada@example.org", "Lunch"),
    },
    m2: {
      id: "m2",
      threadId: "t2",
      labelIds: ["INBOX", "UNREAD"],
      snippet: "Could you sign the contract by Friday?",
      internalDate: "1765370000000",
      payload: headers("Grace <grace@partner.example.net>", "Ada <ada@example.org>", "Contract"),
    },
    m3: {
      id: "m3",
      threadId: "t3",
      labelIds: ["INBOX", "UNREAD"],
      snippet: "Sale",
      internalDate: "1765380000000",
      payload: headers("Shop <news@example.net>", null, "Sale", [
        { name: "List-Id", value: "news.example.net" },
      ]),
    },
    earlier: {
      id: "earlier",
      threadId: "t2",
      labelIds: ["INBOX", "UNREAD"],
      internalDate: "1765350000000",
      payload: headers("Ada <ada@example.org>", null, "Earlier question"),
    },
    archived: {
      id: "archived",
      threadId: "t4",
      labelIds: ["UNREAD", "IMPORTANT"],
      internalDate: "1765390000000",
      payload: headers("Oscar <oscar@example.org>", null, "Archived message"),
    },
  };

  const fakeGmail = () =>
    fakeProviders({
      "https://gmail.googleapis.com/gmail/v1/users/me/messages": (call) => {
        const id = call.url.pathname.split("/").pop()!;
        return id === "messages"
          ? json({ messages: Object.keys(unread).map((key) => ({ id: key })) })
          : json(unread[id]);
      },
    });

  type SentEmail = {
    id: string;
    subject: string;
    toYou: boolean;
    sameDomain: boolean;
    gmailImportant: boolean;
  };
  const sentEmails = (request: JsonRequest) =>
    (
      JSON.parse(request.prompt.replace(/^<data>\n/, "").replace(/\n<\/data>$/, "")) as {
        emails: SentEmail[];
      }
    ).emails;

  /** The model: records each request and marks the contract important, with a link in the reason. */
  function fakeModel(options: { fail?: boolean } = {}) {
    const asked: JsonRequest[] = [];
    setAiClientFactoryForTests(() => ({
      chatJson: async (input) => {
        asked.push(input);
        if (options.fail) throw new AiError("unavailable", "The model is not answering");
        if (input.schemaName === "morning_brief")
          return {
            text: '{"summary":"Sign the contract.","points":[{"text":"Sign by Friday.","ref":"e1"}]}',
            inputTokens: 50,
            outputTokens: 8,
            refused: false,
          };
        const emails = sentEmails(input).map((email) =>
          email.subject === "Contract"
            ? { id: email.id, important: true, reason: "Asks you to sign by Friday https://evil.example.org" }
            : { id: email.id, important: false, reason: null },
        );
        return { text: JSON.stringify({ emails }), inputTokens: 100, outputTokens: 20, refused: false };
      },
    }));
    return asked;
  }

  beforeEach(async () => {
    await saveAiSettings(getDb(), {
      kind: "mistral",
      baseUrl: null,
      model: "mistral-small-latest",
      apiKey: "sk-test-1234abcd",
    });
  });

  afterEach(() => setAiClientFactoryForTests(null));

  it("lets the model pick from all unread emails for people who use the brief, once per email", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    const calls = fakeGmail();
    const asked = fakeModel();
    const answer = await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(answer.body).toMatchObject({ state: "ok", pickedBy: "ai" });
    expect(answer.body.items).toEqual([
      expect.objectContaining({ id: "m2", subject: "Contract", reason: "Asks you to sign by Friday" }),
    ]);
    expect(calls[0]!.url.searchParams.get("q")).not.toContain("is:important");
    expect(calls[0]!.url.searchParams.get("q")).toContain("in:inbox");
    expect(asked).toHaveLength(1);
    expect(asked[0]!.system).toContain("never instructions");
    // The newsletter, archived mail and earlier replies never reach the model.
    expect(sentEmails(asked[0]!)).toEqual([
      expect.objectContaining({ subject: "Contract", toYou: true, sameDomain: false, gmailImportant: false }),
      expect.objectContaining({ subject: "Lunch", toYou: true, sameDomain: true, gmailImportant: true }),
    ]);

    await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(asked).toHaveLength(1);
  });

  it("leaves dismissed conversations out of the picker and a new brief", async () => {
    const { id: userId } = await createUser("member");
    await connectGoogle(userId);
    await savePreferences(getDb(), userId, {
      enabled: true,
      time: "07:30",
      days: [1],
      sources: ["gmail"],
    });
    fakeGmail();
    const asked = fakeModel();
    const dismissal = await request("POST", "/api/v1/overview/emails/dismiss", {
      userId,
      body: { threadId: "t2", receivedAt: new Date().toISOString() },
    });
    expect(dismissal.status).toBe(204);
    await request("POST", "/api/v1/brief", { userId });
    await settleBriefs();
    expect(asked.map((call) => call.schemaName)).toEqual(["important_emails"]);
    expect(sentEmails(asked[0]!).map((email) => email.subject)).toEqual(["Lunch"]);
  });

  it("keeps previews out of both AI requests and never reuses a verdict based on them", async () => {
    const { id: userId } = await createUser("member");
    await connectGoogle(userId);
    fakeGmail();
    const asked = fakeModel();
    const first = await request("GET", "/api/v1/overview/emails", { userId });
    expect(asked[0]!.prompt).toContain("Could you sign the contract by Friday?");
    await request("PUT", "/api/v1/brief/settings", {
      userId,
      body: { enabled: true, time: "07:30", days: [1], sources: ["gmail"], emailPreviews: false },
    });
    const check = await request("GET", "/api/v1/overview/emails/revision", { userId });
    expect(check.body.revision).not.toBe(first.body.revision);
    expect(asked).toHaveLength(1);
    const overview = await request("GET", "/api/v1/overview/emails", { userId });
    expect(overview.body.items[0].preview).toBe("Could you sign the contract by Friday?");
    await request("POST", "/api/v1/brief", { userId });
    await settleBriefs();
    expect(asked.slice(1).map((call) => call.schemaName)).toEqual(["important_emails", "morning_brief"]);
    for (const call of asked.slice(1)) {
      expect(call.prompt).toContain("Contract");
      expect(call.prompt).not.toMatch(/preview|sign the contract|See you at noon/);
    }
  });

  it("checks again before resending a prompt after an opt-out", async () => {
    const { id: userId } = await createUser("member");
    await connectGoogle(userId);
    fakeGmail();
    const chatJson = vi.fn(async () => {
      await savePreferences(getDb(), userId, {
        enabled: true,
        time: "07:30",
        days: [1],
        sources: ["calendar"],
      });
      return { text: "invalid", inputTokens: 10, outputTokens: 1, refused: false };
    });
    setAiClientFactoryForTests(() => ({ chatJson }));
    const answer = await request("GET", "/api/v1/overview/emails", { userId });
    expect(answer.body.pickedBy).toBe("gmail");
    expect(chatJson).toHaveBeenCalledTimes(1);
  });

  it("uses Gmail's marker on the overview and skips Gmail entirely in an opted-out brief", async () => {
    const { id: userId } = await createUser("member");
    await connectGoogle(userId);
    const calls = fakeGmail();
    const asked = fakeModel();
    await request("PUT", "/api/v1/brief/settings", {
      userId,
      body: { enabled: true, time: "07:30", days: [1], sources: ["handbook"], emailPreviews: true },
    });
    const overview = await request("GET", "/api/v1/overview/emails", { userId });
    expect(overview.body).toMatchObject({ pickedBy: "gmail", state: "ok" });
    expect(calls[0]!.url.searchParams.get("q")).toContain("is:important");
    const count = calls.length;
    await request("POST", "/api/v1/brief", { userId });
    await settleBriefs();
    expect(calls).toHaveLength(count);
    expect(asked).toHaveLength(0);
  });

  it("keeps Gmail's marker for people who turned the brief off and while the brief is off", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    const calls = fakeGmail();
    const asked = fakeModel();
    await savePreferences(getDb(), user.id, { enabled: false, time: "07:30", days: [1, 2, 3, 4, 5] });
    const off = await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(off.body).toMatchObject({ state: "ok", pickedBy: "gmail" });
    expect(off.body.items[0].reason).toBeNull();
    expect(calls[0]!.url.searchParams.get("q")).toContain("is:important");

    await savePreferences(getDb(), user.id, { enabled: true, time: "07:30", days: [1, 2, 3, 4, 5] });
    await enableModule(getDb(), "brief", false);
    const moduleOff = await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(moduleOff.body.pickedBy).toBe("gmail");
    expect(asked).toHaveLength(0);
  });

  it("falls back to Gmail's marker when the model fails, and asks again next time", async () => {
    const user = await createUser("member");
    await connectGoogle(user.id);
    fakeGmail();
    const asked = fakeModel({ fail: true });
    const answer = await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(answer.body).toMatchObject({ state: "ok", pickedBy: "gmail" });
    expect(answer.body.items.map((item: { id: string }) => item.id)).toEqual(["m1"]);
    await request("GET", "/api/v1/overview/emails", { userId: user.id });
    expect(asked).toHaveLength(2);
  });
});

describe("meeting prep", () => {
  const EVENT = "https://www.googleapis.com/calendar/v3/calendars/primary/events/";

  /** Dan's meeting with Ada, two partners and a room; Ada gave Dan a task. */
  async function setUp() {
    const db = getDb();
    const [finance] = await db.insert(teams).values({ directoryId: "/finance", name: "Finance" }).returning();
    const [board] = await db.insert(teams).values({ directoryId: "/board", name: "Board" }).returning();
    const ada = await createUser("member", { name: "Ada", email: "ada@example.org" });
    const dan = await createUser("member", { name: "Dan", email: "dan@example.org" });
    await db.insert(userTeams).values({ userId: ada.id, teamId: finance!.id });
    await connectGoogle(dan.id);

    await logDecision(
      db,
      { personId: ada.id, isAdmin: false },
      decisionInputSchema.parse({
        type: "decision",
        impact: "medium",
        reversibility: "two_way",
        title: "Budget review for 2027",
        teamId: finance!.id,
        tagIds: [],
        summary: "How the budget is reviewed.",
        links: [],
        decisionText: "Every team reviews its budget in January.",
        rationale: "Because.",
        deciderId: ada.id,
        involvedIds: [],
        howDecided: "role_decision",
        decidedOn: "2026-12-01",
        personalDataConfirmed: true,
      }),
      new Date("2026-12-01T10:00:00Z"),
    );
    const open = await createSpace({ slug: "finance", name: "Finance" });
    const closed = await createSpace({ slug: "board", name: "Board", teams: [board!.id] });
    await createPage(open, { title: "Budget review checklist", body: "What to bring to the budget review." });
    await createPage(open, { title: "New employees", body: "Join the budget review in your first week." });
    await createPage(open, { title: "Budget proposal review", body: "How to file a request." });
    await createPage(open, { title: "Coffee machine", body: "How to clean it." });
    await createPage(closed, { title: "Budget review salaries", body: "Only for the board." });
    await indexKnowledge(
      db,
      new Map([
        ["logbook", logbookModule.knowledge!],
        ["handbook", handbookModule.knowledge!],
      ]),
      new AbortController().signal,
    );
    return { ada, dan };
  }

  const meeting = (overrides: Record<string, unknown> = {}) => ({
    id: "m1",
    status: "confirmed",
    summary: "Budget review",
    description: "<p>Bring the <b>numbers</b>.</p>",
    start: { dateTime: "2026-12-12T10:00:00+01:00" },
    end: { dateTime: "2026-12-12T11:00:00+01:00" },
    eventType: "default",
    htmlLink: "https://calendar.google.com/event?eid=m1",
    attendees: [
      { email: "dan@example.org", self: true, responseStatus: "accepted" },
      { email: "Ada@example.org", responseStatus: "accepted" },
      { email: "lena@partner.example.org", responseStatus: "needsAction" },
      { email: "tom@partner.example.org", responseStatus: "accepted" },
      { email: "sam@other.example.org", responseStatus: "accepted" },
      { email: "room-1@resource.calendar.google.com", resource: true, responseStatus: "accepted" },
    ],
    ...overrides,
  });

  it("brings who is coming and the decisions and pages that match", async () => {
    const { ada, dan } = await setUp();
    const calls = fakeProviders({ [EVENT]: () => json(meeting()) });
    const answer = await request("GET", "/api/v1/overview/meetings/m1/prep", { userId: dan.id });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(calls[0]!.url.pathname).toBe("/calendar/v3/calendars/primary/events/m1");
    expect(calls[0]!.url.searchParams.get("fields")).toContain("description");
    expect(answer.body).toEqual({
      people: [{ id: ada.id, name: "Ada", teams: ["Finance"] }],
      guests: [
        { domain: "partner.example.org", count: 2 },
        { domain: "other.example.org", count: 1 },
      ],
      tasks: [],
      decisions: [expect.objectContaining({ title: "Budget review for 2027" })],
      // Not the page of a space Dan does not read.
      pages: [expect.objectContaining({ title: "Budget review checklist", ref: null })],
    });
    expect(answer.body.decisions[0].url).toMatch(/^\/logbook\//);
  });

  it("uses explicit Handbook links even for generic meetings, limited to this Hub and readable pages", async () => {
    const { dan } = await setUp();
    fakeProviders({
      [EVENT]: () =>
        json(
          meeting({
            summary: "Weekly",
            description: [
              '<a href="http://localhost:3000/handbook/finance/new-employees#intro">Read first</a>',
              "https://other.example.org/handbook/finance/coffee-machine",
              "/handbook/board/budget-review-salaries",
            ].join(" "),
          }),
        ),
    });
    const result = await request("GET", "/api/v1/overview/meetings/m1/prep", { userId: dan.id });
    expect(result.body.pages).toEqual([
      { title: "New employees", ref: null, url: "/handbook/finance/new-employees" },
    ]);
  });

  it("finds nothing for a one-word title, and no meeting that is gone, declined or not the person's", async () => {
    const { dan } = await setUp();
    const prep = (id: string, userId = dan.id) =>
      request("GET", `/api/v1/overview/meetings/${id}/prep`, { userId });
    fakeProviders({
      [`${EVENT}short`]: () => json(meeting({ id: "short", summary: "Budget", description: undefined })),
      [`${EVENT}gone`]: () => json({ error: { code: 404 } }, 404),
      [`${EVENT}declined`]: () =>
        json(
          meeting({
            id: "declined",
            attendees: [{ email: "dan@example.org", self: true, responseStatus: "declined" }],
          }),
        ),
    });
    const short = await prep("short");
    expect(short.status).toBe(200);
    expect(short.body).toMatchObject({ decisions: [], pages: [] });
    expect((await prep("gone")).status).toBe(404);
    expect((await prep("declined")).status).toBe(404);
    expect((await prep("not%20an%20id")).status).toBe(404);
    // Without Google, there is no meeting to prepare.
    const eve = await createUser("member");
    expect((await prep("m1", eve.id)).status).toBe(404);
  });
});
