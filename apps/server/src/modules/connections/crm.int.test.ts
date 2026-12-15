import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrmAccount } from "@hub/shared/api/crm";
import { resetConfigForTests } from "../../config";
import { getDb } from "../../db/client";
import { agentActivity, auditLog, oauthClients, users } from "../../db/schema";
import { exchangeCode, refreshTokens, startAuthorization } from "../../agents/oauth/flow";
import { createUser, request, resetDatabase } from "../../test/helpers";
import { crmCommand } from "./crm-policy";
import { searchCrm } from "./crm-search";
import { connections, connectionRequests } from "./schema";
import { hasActiveConnection, withActiveConnection } from "./store";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

const CRM = "https://crm.example.org";
const path = "/api/v1/connections/crm";
const tool = "find_crm_contacts";
const verifier = randomBytes(32).toString("base64url");
const challenge = (value: string) => createHash("sha256").update(value).digest("base64url");
const accounts = { Alex: randomUUID(), Kim: randomUUID() };
const shared = { name: "River Gray", id: randomUUID() };
const privateContacts = {
  Alex: { name: "Willow Gray", id: randomUUID() },
  Kim: { name: "Hazel Gray", id: randomUUID() },
};
type Person = keyof typeof accounts;
const expected = (who: Person) => ({
  contacts: [shared, privateContacts[who]].map(({ name, id }) => ({ name, url: CRM + "/contacts/" + id })),
});

type Call = {
  url: URL;
  body: string;
  auth: string;
  redirect?: RequestInit["redirect"];
  signal: AbortSignal | null | undefined;
};
type Handler = (call: Call) => Response | Promise<Response>;

/** Each fake CRM token names exactly one principal. Include an unexpected email to prove it is discarded. */
function fakeCrm() {
  const calls: Call[] = [];
  const grants = new Map<string, Person>();
  const hooks: Record<string, Handler> = {};
  vi.stubGlobal("fetch", async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const call = {
      url,
      body: String(init.body ?? ""),
      auth: new Headers(init.headers).get("authorization") ?? "",
      redirect: init.redirect,
      signal: init.signal,
    };
    calls.push(call);
    if (url.origin !== CRM || url.search || init.redirect !== "error")
      throw new Error("Unpinned destination");
    const handler = hooks[url.pathname];
    if (handler) return handler(call);
    const fields = new URLSearchParams(call.body);
    if (url.pathname === "/oauth/hub/token") {
      const code = fields.get("code");
      const person = code === "Alex" || code === "Kim" ? code : grants.get(fields.get("refresh_token") ?? "");
      if (!person) return new Response(null, { status: 400 });
      const access = randomUUID(),
        refresh = randomUUID();
      grants.set(access, person);
      grants.set(refresh, person);
      return Response.json({
        token_type: "Bearer",
        scope: "contacts:lookup",
        access_token: access,
        refresh_token: refresh,
        expires_in: 300,
        account: { id: accounts[person], name: person },
      });
    }
    if (url.pathname === "/oauth/hub/revoke") {
      grants.delete(fields.get("token") ?? "");
      return new Response(null, { status: 204 });
    }
    const who = grants.get(call.auth.slice("Bearer ".length));
    if (!who) return new Response(null, { status: 401 });
    if (url.pathname === "/api/v1/hub/contacts/access") return new Response(null, { status: 204 });
    if (url.pathname === "/api/v1/hub/contacts/search" && init.method === "POST") {
      return Response.json({
        contacts:
          JSON.parse(call.body).query === "Gray"
            ? [{ ...shared, email: "private@example.org" }, privateContacts[who]]
            : [],
      });
    }
    throw new Error("Unknown endpoint");
  });
  return { hooks, calls, grants };
}

let crm: ReturnType<typeof fakeCrm>;
let admin: Awaited<ReturnType<typeof createUser>>;
let userId: string;

beforeEach(async () => {
  await resetDatabase();
  vi.stubEnv("CRM_ORIGIN", CRM);
  resetConfigForTests();
  crm = fakeCrm();
  admin = await createUser("superadmin");
  userId = (await createUser("member")).id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetConfigForTests();
});

async function policy(enabled = true, ai = true) {
  const saved = await request("PUT", path + "/policy", { userId: admin.id, body: { enabled, ai } });
  expect(saved.body).toEqual({ origin: CRM, enabled, ai });
}
async function status(id = userId): Promise<CrmAccount> {
  return (await request("GET", "/api/v1/connections", { userId: id })).body.crm;
}
async function start(id = userId) {
  const result = await request("POST", path + "/start", { userId: id });
  expect(result.status).toBe(200);
  const url = new URL(result.body.url);
  expect(url.origin + url.pathname).toBe(CRM + "/oauth/hub/authorize");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: "meldgrove-hub",
    redirect_uri: "http://localhost:3000/api/v1/connections/crm/callback",
    scope: "contacts:lookup",
    response_type: "code",
    code_challenge_method: "S256",
  });
  const state = url.searchParams.get("state")!;
  expect(state).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  return { callback: path + "/callback?state=" + state, state, pkce: url.searchParams.get("code_challenge") };
}
async function connect(id = userId, person: Person = "Alex") {
  const { callback } = await start(id);
  const result = await request("GET", callback + "&code=" + person, { userId: id });
  expect(result.headers.get("location")).toBe("/settings#connections");
  const { pending } = await status(id);
  expect(pending?.name).toBe(person);
  const confirm = await request("POST", path + "/confirm", {
    userId: id,
    body: { id: pending!.id, approve: true },
  });
  expect(confirm.status).toBe(204);
  const account = await status(id);
  expect(account.connected).toBe(true);
  return account.binding!;
}
function search(binding: string, id = userId, query = "Gray") {
  return request("POST", path + "/search", { userId: id, body: { query, binding } });
}

async function client() {
  const [row] = await getDb()
    .insert(oauthClients)
    .values({
      registration: "dynamic",
      clientId: randomUUID(),
      name: "Assistant",
      redirectUris: ["https://assistant.example.org/return"],
    })
    .returning();
  return row!;
}
type Client = Awaited<ReturnType<typeof client>>;
async function consent(app: Client, id = userId) {
  const url = await startAuthorization(getDb(), {
    client_id: app.clientId,
    response_type: "code",
    code_challenge: challenge(verifier),
    code_challenge_method: "S256",
  });
  const route = "/api/v1/agents/requests/" + new URL(url).searchParams.get("request");
  const page = await request("GET", route, { userId: id });
  expect(page.status).toBe(200);
  return { route, binding: page.body.crm?.binding as string | undefined };
}
async function grant(app: Client, crmAccess: boolean, id = userId) {
  const { route, binding } = await consent(app, id);
  if (crmAccess) expect(binding).toBeTruthy();
  const result = await request("POST", route, {
    userId: id,
    body: { approve: true, crmBinding: crmAccess ? binding : undefined },
  });
  expect(result.status).toBe(200);
  const code = new URL(result.body.redirectUrl).searchParams.get("code")!;
  return () => exchangeCode(getDb(), app, { code, code_verifier: verifier });
}
async function authorize(app: Client, crmAccess = true, id = userId) {
  return (await grant(app, crmAccess, id))();
}
function rpc(token: string, name?: string, args: Record<string, string> = { query: "Gray" }) {
  return request("POST", "/mcp", {
    token,
    headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: name ? "tools/call" : "tools/list",
      params: name ? { name, arguments: args } : {},
    },
  });
}
async function hidden(token: string) {
  expect(JSON.stringify((await rpc(token)).body)).not.toContain(tool);
  const call = await rpc(token, tool);
  expect(call.body.error ?? call.body.result?.isError).toBeTruthy();
  expect(JSON.stringify(call.body)).not.toContain("Gray");
}

describe("personal CRM follow-ups", () => {
  const listPath = path + "/follow-ups";
  const url = "/api/v1/hub/follow-ups";
  const scope = "contacts:lookup follow-ups:manage";
  const item = {
    entityType: "deal",
    entityId: randomUUID(),
    revision: randomUUID(),
    label: "Garden",
    action: "Call back",
    dueDate: "2026-03-29",
  };
  const read = (binding: string) => request("POST", listPath, { userId, body: { binding } });
  it("does not grant follow-up access to contact-only connections, including an unexpected broader token", async () => {
    await policy();
    const binding = await connect();
    expect((await read(binding)).status).toBe(403);
    expect(crm.calls.some((call) => call.url.pathname === url)).toBe(false);
    const { callback } = await start();
    crm.hooks["/oauth/hub/token"] = () =>
      Response.json({
        token_type: "Bearer",
        scope,
        access_token: "unexpected",
        refresh_token: "other",
        expires_in: 300,
        account: { id: accounts.Alex, name: "Alex" },
      });
    const result = await request("GET", callback + "&code=Alex", { userId });
    expect(result.headers.get("location")).toContain("failed");
    expect((await status()).followUps).toBe(false);
  });
  it("binds changes to the confirmed person, strips extra fields and preserves contact search after stale edits", async () => {
    await policy();
    const startResult = await request("POST", listPath + "/start", { userId });
    const params = new URL(startResult.body.url).searchParams;
    expect(params.get("scope")).toBe(scope);
    crm.hooks["/oauth/hub/token"] = () =>
      Response.json({
        token_type: "Bearer",
        scope,
        access_token: "combined",
        refresh_token: "renew",
        expires_in: 300,
        account: { id: accounts.Alex, name: "Alex" },
      });
    await request("GET", path + "/callback?code=Alex&state=" + params.get("state"), { userId });
    const pending = (await status()).pending!;
    expect(pending.followUps).toBe(true);
    await request("POST", path + "/confirm", { userId, body: { id: pending.id, approve: true } });
    const binding = (await status()).binding!;
    crm.hooks[url] = (call) => {
      if (call.auth !== "Bearer combined") throw new Error("Wrong account");
      return call.body
        ? Response.json({ ok: true })
        : Response.json({
            today: item.dueDate,
            canWrite: true,
            items: [{ ...item, email: "hidden@example.org" }],
          });
    };
    expect((await read(binding)).body).toEqual({ today: item.dueDate, canWrite: true, items: [item] });
    const change = {
      entityType: item.entityType,
      entityId: item.entityId,
      revision: item.revision,
      dueDate: null,
    };
    const write = (edit: unknown, approval = binding) =>
      request("POST", listPath + "/change", { userId, body: { binding: approval, change: edit } });
    expect((await write({ ...change, action: "new text" })).status).toBe(422);
    expect((await write(change, "f".repeat(64))).status).toBe(403);
    expect((await write(change)).status).toBe(204);
    expect(JSON.parse(crm.calls.at(-1)!.body)).toEqual(change);
    crm.hooks[url] = () => new Response(null, { status: 404 });
    expect((await write({ ...change, dueDate: "2026-04-04" })).status).toBe(409);
    expect((await status()).connected).toBe(true);
    await request("DELETE", path, { userId });
    expect((await read(binding)).status).toBe(409);
  });
});

describe("CRM contact lookup", () => {
  it("starts off with an origin, requires a superadmin, audits both interfaces and rejects supplied endpoints", async () => {
    expect((await request("GET", path + "/policy", { userId: admin.id })).body).toEqual({
      origin: CRM,
      enabled: false,
      ai: false,
    });
    expect(
      (await request("PUT", path + "/policy", { userId, body: { enabled: true, ai: true } })).status,
    ).toBe(403);
    expect((await request("POST", path + "/start", { userId })).status).toBe(403);
    expect(
      (
        await request("PUT", path + "/policy", {
          userId: admin.id,
          body: { enabled: true, ai: false, origin: "https://other.example.org" },
        })
      ).status,
    ).toBe(422);
    await policy(true, false);
    const log = vi.fn();
    await crmCommand.run(["people-and-ai", "--as", admin.email], log);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ origin: CRM, enabled: true, ai: true }));
    expect(await getDb().select().from(auditLog).where(eq(auditLog.action, "crm.policy"))).toHaveLength(2);
    expect(crm.calls).toHaveLength(0);
  });

  it("uses one-use state tied to the person and session, S256 and a separate account confirmation", async () => {
    await policy();
    const first = await start();
    expect(
      (await request("GET", first.callback + "&code=Alex", { userId: admin.id })).headers.get("location"),
    ).toContain("failed");
    expect(
      (
        await request("GET", first.callback + "&code=Alex", {
          userId,
          headers: { "x-test-session": "other" },
        })
      ).headers.get("location"),
    ).toContain("failed");
    const cancelled = await start();
    expect(
      (await request("GET", cancelled.callback + "&error=access_denied", { userId })).headers.get("location"),
    ).toContain("cancelled");
    expect(crm.calls).toHaveLength(0);
    const { callback, pkce, state } = await start();
    expect(JSON.stringify(await getDb().select().from(connectionRequests))).not.toContain(state);
    await request("GET", callback + "&code=Alex", { userId });
    const proof = new URLSearchParams(crm.calls[0]!.body).get("code_verifier")!;
    expect(proof).toHaveLength(43);
    expect(challenge(proof)).toBe(pkce);
    expect((await request("GET", callback + "&code=Alex", { userId })).headers.get("location")).toContain(
      "failed",
    );
    expect(crm.calls).toHaveLength(1);
    const pending = await status();
    expect(pending).toMatchObject({ pending: { name: "Alex" }, binding: null, connected: false });
    const body = { id: pending.pending!.id, approve: false };
    expect(
      (await request("POST", path + "/confirm", { userId, headers: { "x-test-session": "other" }, body }))
        .status,
    ).toBe(409);
    expect((await request("POST", path + "/confirm", { userId, body })).status).toBe(204);
    expect(crm.calls.at(-1)?.url.pathname).toBe("/oauth/hub/revoke");
    expect((await status()).pending).toBeNull();
    expect(
      (await request("POST", path + "/confirm", { userId, body: { ...body, approve: true } })).status,
    ).toBe(409);
  });

  it("uses the person's grant, sends only explicit names in a POST, returns only names and pinned links, and never starts a brief", async () => {
    await policy();
    const alex = await connect();
    const kim = await connect(admin.id, "Kim");
    const stored = JSON.stringify(await getDb().select().from(connections));
    for (const token of crm.grants.keys()) expect(stored).not.toContain(token);
    expect(await hasActiveConnection(getDb(), userId)).toBe(false);
    expect(await getDb().select().from(users).where(withActiveConnection(getDb(), users.id))).toHaveLength(0);
    expect((await search(alex, admin.id)).status).toBe(403);
    expect((await search(alex, userId, " ")).status).toBe(422);
    const result = await search(alex, userId, " Gray ");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.body).toEqual(expected("Alex"));
    expect((await search(kim, admin.id)).body).toEqual(expected("Kim"));
    expect((await search(alex, userId, "Unknown")).body).toEqual({ contacts: [] });
    expect(crm.calls.slice(2).map((call) => call.body)).toEqual([
      '{"query":"Gray"}',
      '{"query":"Gray"}',
      '{"query":"Unknown"}',
    ]);
  });

  it("does not follow redirects, forward upstream errors, or confuse an outage, rate limit or access denial with no matches", async () => {
    await policy();
    const key = await connect();
    const endpoint = "/api/v1/hub/contacts/search";
    crm.hooks[endpoint] = () => Response.redirect("https://other.example.org");
    expect((await search(key)).status).toBe(503);
    crm.hooks[endpoint] = () => {
      throw new Error("sensitive contact name");
    };
    const failed = await search(key);
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("sensitive");
    crm.hooks[endpoint] = () => new Response("private", { status: 429, headers: { "Retry-After": "9" } });
    const limited = await search(key);
    expect(limited.status).toBe(429);
    expect(limited.body.retryAfter).toBe(9);
    expect(limited.headers.get("retry-after")).toBe("9");
    crm.hooks[endpoint] = () => new Response("private", { status: 403 });
    expect((await search(key)).status).toBe(403);
    expect((await search(key)).status).toBe(409);
    expect((await status()).connected).toBe(false);
  });

  it("rotates once even on concurrent requests and never uses refreshed credentials for a different account", async () => {
    await policy();
    const key = await connect();
    const expire = () =>
      getDb()
        .update(connections)
        .set({ accessTokenExpiresAt: new Date(0) });
    await expire();
    const results = await Promise.all([search(key), search(key)]);
    expect(results.map((r) => r.body)).toEqual([expected("Alex"), expected("Alex")]);
    expect(crm.calls.filter((c) => c.body.includes("grant_type=refresh_token"))).toHaveLength(1);
    await expire();
    crm.hooks["/oauth/hub/token"] = () =>
      Response.json({
        token_type: "Bearer",
        scope: "contacts:lookup",
        expires_in: 300,
        access_token: "different",
        refresh_token: "other",
        account: { id: accounts.Kim, name: "Kim" },
      });
    expect((await search(key)).status).toBe(409);
    expect((await status()).connected).toBe(false);
  });

  it("keeps the connection when the person leaves while the CRM replaces the token", async () => {
    await policy();
    const key = await connect();
    await getDb()
      .update(connections)
      .set({ accessTokenExpiresAt: new Date(0) });
    const [before] = await getDb().select().from(connections);
    const asked = Promise.withResolvers<void>(),
      answer = Promise.withResolvers<void>();
    crm.hooks["/oauth/hub/token"] = async () => {
      asked.resolve();
      await answer.promise;
      crm.grants.set("access-2", "Alex");
      return Response.json({
        token_type: "Bearer",
        scope: "contacts:lookup",
        expires_in: 300,
        access_token: "access-2",
        refresh_token: "refresh-2",
        account: { id: accounts.Alex, name: "Alex" },
      });
    };
    const leaving = new AbortController();
    const caller = { userId, approval: key };
    const left = searchCrm(caller, "Gray", leaving.signal);
    await asked.promise;
    leaving.abort();
    await expect(left).rejects.toMatchObject({ code: "crm_unavailable" });
    // The next request waits for the same exchange and never sends the replaced token.
    const next = search(key);
    answer.resolve();
    expect((await next).body).toEqual(expected("Alex"));
    expect(crm.calls.filter((c) => c.body.includes("grant_type=refresh_token"))).toHaveLength(1);
    const [after] = await getDb().select().from(connections);
    expect(after).toMatchObject({ id: before!.id, status: "active", refreshingUntil: null });
  });

  it("discards a delayed response after disconnect, even if remote revocation is offline", async () => {
    await policy();
    const key = await connect();
    const waiting = Promise.withResolvers<void>(),
      answer = Promise.withResolvers<Response>();
    crm.hooks["/api/v1/hub/contacts/search"] = () => {
      waiting.resolve();
      return answer.promise;
    };
    crm.hooks["/oauth/hub/revoke"] = () => {
      throw new Error("offline");
    };
    const pending = search(key);
    await waiting.promise;
    expect((await request("DELETE", path, { userId })).status).toBe(204);
    answer.resolve(Response.json({ contacts: [shared] }));
    const late = await pending;
    expect(late.status).toBe(409);
    expect(JSON.stringify(late.body)).not.toContain(shared.name);
    expect((await search(key)).status).toBe(409);
    expect(await getDb().select().from(connections)).toHaveLength(0);
  });

  it("refuses stale roles, an old account, an old policy and a change of origin even after restoring the old address", async () => {
    await policy();
    const original = await connect();
    const key = await connect(userId, "Kim");
    expect((await search(original)).status).toBe(403);
    await getDb()
      .update(users)
      .set({ roleCheckedAt: new Date(0) })
      .where(eq(users.id, userId));
    expect((await search(key)).status).toBe(409);
    await getDb().update(users).set({ roleCheckedAt: new Date() }).where(eq(users.id, userId));
    await policy(false, false);
    await policy();
    expect((await search(key)).status).toBe(409);
    const fresh = await connect();
    for (const origin of ["https://new.example.org", CRM]) {
      vi.stubEnv("CRM_ORIGIN", origin);
      resetConfigForTests();
      expect((await search(fresh)).status).toBe(409);
    }
    expect(crm.calls.filter((call) => call.url.pathname.endsWith("/search"))).toHaveLength(0);
  });
});

describe("AI client access to CRM", () => {
  it("requires both opt-ins, replaces old codes and tokens, isolates clients with the same name and keeps Hub-only calls independent", async () => {
    await policy(true, false);
    await connect();
    const app = await client();
    expect((await consent(app)).binding).toBeUndefined();
    const hubOnly = await authorize(app, false);
    const unused = await grant(app, false);
    await policy();
    await hidden(hubOnly.access_token);
    const approved = await authorize(app);
    await expect(unused()).rejects.toThrow();
    await expect(refreshTokens(getDb(), app, { refresh_token: hubOnly.refresh_token })).rejects.toThrow();
    expect((await rpc(hubOnly.access_token)).status).toBe(401);
    const first = await consent(app);
    const second = await consent(await client());
    expect(first.binding).not.toBe(second.binding);
    expect(
      (await request("POST", second.route, { userId, body: { approve: true, crmBinding: first.binding } }))
        .status,
    ).toBe(409);
    const other = await authorize(await client(), false);
    await hidden(other.access_token);
    const tools = await rpc(approved.access_token);
    expect(
      tools.body.result.tools.filter((entry: { name: string }) => entry.name.includes("crm")),
    ).toMatchObject([{ name: tool, annotations: { readOnlyHint: true } }]);
    expect(crm.calls.at(-1)?.url.pathname).toBe("/api/v1/hub/contacts/access");
    const count = crm.calls.length;
    await rpc(approved.access_token, "search", { query: "Hub" });
    await rpc(approved.access_token, "fetch", { id: "crm:invalid" });
    expect(crm.calls).toHaveLength(count);
    const bot = await request("POST", "/api/v1/agents/service-tokens", {
      userId: admin.id,
      body: { name: "Bot", teamIds: [] },
    });
    expect(bot.status).toBe(201);
    expect((await rpc(bot.body.secret, tool)).status).toBe(401);
  });

  it("returns only each person's names and links, audits the actor and count without the term, and logs failures without provider data", async () => {
    await policy();
    const app = await client();
    for (const [id, person] of [
      [userId, "Alex"],
      [admin.id, "Kim"],
    ] as const) {
      const key = await connect(id, person);
      const token = await authorize(app, true, id);
      const result = await rpc(token.access_token, tool);
      expect(result.body.result.structuredContent).toEqual(expected(person));
      expect(result.body.result.structuredContent).toEqual((await search(key, id)).body);
      expect(crm.calls.at(-2)?.auth).not.toContain(token.access_token);
    }
    const renewed = await authorize(app);
    crm.hooks["/api/v1/hub/contacts/search"] = () => new Response("Gray", { status: 503 });
    expect((await rpc(renewed.access_token, tool)).body.result.isError).toBe(true);
    const log = await getDb().select().from(agentActivity);
    expect(log).toMatchObject([
      { userId, client: "Assistant", action: tool, query: null, results: 2 },
      { userId: admin.id, client: "Assistant", action: tool, query: null, results: 2 },
      { userId, client: "Assistant", action: tool, query: null, results: null },
    ]);
    expect(JSON.stringify(log)).not.toContain("Gray");
  });

  it("AI disable and CRM disconnect invalidate approvals permanently, including stale consent screens and rotated tokens", async () => {
    await policy();
    const key = await connect();
    const app = await client();
    const token = await authorize(app);
    const stale = await consent(app);
    await policy(true, false);
    await hidden(token.access_token);
    expect((await search(key)).status).toBe(200);
    await policy();
    const rotated = await refreshTokens(getDb(), app, { refresh_token: token.refresh_token });
    await hidden(rotated.access_token);
    expect(
      (await request("POST", stale.route, { userId, body: { approve: true, crmBinding: stale.binding } }))
        .status,
    ).toBe(409);
    const renewed = await authorize(app);
    expect((await request("DELETE", path, { userId })).status).toBe(204);
    await hidden(renewed.access_token);
    await connect();
    await hidden(renewed.access_token);
  });

  it("disconnects one app without affecting personal searches, and hides a revoked CRM grant during discovery", async () => {
    await policy();
    const key = await connect();
    const app = await client();
    const { access_token } = await authorize(app);
    const apps = await request("GET", "/api/v1/agents/apps", { userId });
    expect(apps.body.items[0].crm).toBe(true);
    expect((await request("DELETE", "/api/v1/agents/apps/" + apps.body.items[0].id, { userId })).status).toBe(
      204,
    );
    await hidden(access_token);
    expect((await search(key)).status).toBe(200);
    const other = await authorize(app);
    crm.hooks["/api/v1/hub/contacts/access"] = () => new Response(null, { status: 403 });
    await hidden(other.access_token);
    expect((await status()).connected).toBe(false);
  });
});
