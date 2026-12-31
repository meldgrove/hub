import { createHash } from "node:crypto";
import { z } from "zod";
import { meSchema } from "@hub/shared/api/users";
import { eq } from "drizzle-orm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { config, resetConfigForTests } from "../config";
import { getDb } from "../db/client";
import {
  accounts,
  credentials,
  oauthClients,
  oauthGrants,
  oauthRequests,
  sessions,
  users,
  userTeams,
} from "../db/schema";
import { issueCredential, resolveBearer } from "../agents/credentials";
import { resolveServiceToken } from "../agents/service-tokens";
import { exchangeCode, refreshTokens } from "../agents/oauth/flow";
import { mappingTemplate, staffOperation } from "../directory/commands";
import { directory } from "../directory";
import { refreshNativeStaff } from "../directory/native";
import { createApp } from "../http/app";
import { switchAccess } from "../switch-access";
import { resetDatabase } from "../test/helpers";

const issuer = "https://login.example.org";
const origin = "http://localhost:3000";
const sub = "approved";
const groups = ["/hub", "/teams/Design", "/hub-admins", "/hub-superadmins"];
const active = { active: true, protected: true, sub, revision: "rev-1", groups };
const minute = 60_000;
const now = () => Math.floor(Date.now() / 1000);
const before = (minutes: number) => new Date(Date.now() - minutes * minute);
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let app: ReturnType<typeof createApp>;
let idToken = "";
let nextKey: CryptoKey;
let status: unknown;
let posted: URLSearchParams;
const headers = { origin, "content-type": "application/json" };
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");

beforeAll(async () => {
  vi.stubEnv("IAM_NATIVE", "1");
  vi.stubEnv("DIRECTORY", "oidc");
  vi.stubEnv("OIDC_ISSUER", issuer);
  vi.stubEnv("GROUP_SUPERADMINS", "/hub-superadmins");
  resetConfigForTests();
  keys = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(keys.publicKey)), alg: "RS256", kid: "one", use: "sig" };
  const next = await generateKeyPair("ES256");
  nextKey = next.privateKey;
  const nextJwk = { ...(await exportJWK(next.publicKey)), alg: "ES256", kid: "two", use: "sig" };
  vi.stubGlobal("fetch", async (input: Request | string | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/auth",
        token_endpoint: issuer + "/token",
        userinfo_endpoint: issuer + "/me",
        end_session_endpoint: issuer + "/logout",
        jwks_uri: issuer + "/keys",
        id_token_signing_alg_values_supported: ["RS256", "ES256"],
      });
    if (req.url === issuer + "/keys") return Response.json({ keys: [key, nextJwk] });
    if (req.url === issuer + "/token") {
      posted = new URLSearchParams(await req.text());
      return Response.json({
        access_token: "access",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 900,
      });
    }
    if (req.url === issuer + "/native/status") {
      if (req.redirect !== "error" || !req.signal) throw new Error("Missing status request protections");
      const body = z.record(z.string(), z.string()).parse(await req.json());
      if (body.client_id !== "hub" || body.client_secret !== config().OIDC_CLIENT_SECRET || body.sub !== sub)
        return Response.json({}, { status: 401 });
      if (status === "offline") throw new Error("Unavailable");
      return Response.json(status);
    }
    throw new Error("Unexpected request");
  });
  app = createApp();
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetConfigForTests();
});

beforeEach(async () => {
  await resetDatabase();
  status = active;
});

async function signIn(sid: string, extra: Record<string, unknown> = {}, next = false) {
  const start = await app.request(origin + "/api/auth/sign-in/social", {
    method: "POST",
    headers,
    body: JSON.stringify({ provider: "oidc", callbackURL: "/", errorCallbackURL: "/sign-in" }),
  });
  expect(start.status).toBe(200);
  const authorization = new URL(z.object({ url: z.url() }).parse(await start.json()).url);
  const query = authorization.searchParams;
  expect(query.get("code_challenge_method")).toBe("S256");
  expect(query.get("response_type")).toBe("code");
  expect(query.get("scope")?.split(" ").sort()).toEqual(["email", "groups", "openid", "profile"]);
  expect(query.get("nonce")).toBeTruthy();
  const url = new URL(query.get("redirect_uri")!);
  expect(url.href).toBe(origin + "/api/auth/callback/oidc");
  url.searchParams.set("code", "one-time");
  url.searchParams.set("state", query.get("state")!);
  idToken = await new SignJWT({
    sub,
    sid,
    nonce: query.get("nonce"),
    email: "person@example.org",
    name: "Person",
    email_verified: true,
    groups,
    mg_rev: "rev-1",
    mg_protected: true,
    auth_time: now(),
    ...extra,
  })
    .setIssuer(issuer)
    .setAudience("hub")
    .setIssuedAt()
    .setExpirationTime("10m")
    .setProtectedHeader(next ? { alg: "ES256", kid: "two" } : { alg: "RS256", kid: "one" })
    .sign(next ? nextKey : keys.privateKey);
  const end = await app.request(url.href, { headers: { cookie: cookies(start) } });
  expect(end.status).toBe(302);
  return { cookie: cookies(end), location: end.headers.get("location"), token: idToken };
}

function me(cookie: string) {
  return app.request(origin + "/api/v1/me", { headers: { cookie } });
}

async function member(sid = "one", extra?: Record<string, unknown>) {
  const login = await signIn(sid, extra);
  expect(login.location).not.toContain("error");
  const response = await me(login.cookie);
  expect(response.status).toBe(200);
  const profile = meSchema.parse(await response.json());
  return { ...login, profile };
}

it("uses the verified code exchange, binds an ordinary member and caps the browser at auth_time + 12h", async () => {
  const authTime = now() - 8 * 3600;
  const { cookie, profile } = await member("one", { auth_time: authTime });
  expect(posted.get("client_secret")).toBe(config().OIDC_CLIENT_SECRET);
  expect(posted.get("code_verifier")).toBeTruthy();
  expect(profile).toMatchObject({ role: "member", teams: [{ name: "Design" }] });
  expect(profile.nativeAccountUrl).toBe(issuer + "/account");
  const [record] = await getDb().select().from(sessions);
  expect(record?.expiresAt.getTime()).toBe((authTime + 12 * 3600) * 1000);
  expect(record?.nativeLogoutHint).toMatch(/^v2:/);
  expect((await getDb().select().from(accounts))[0]).toMatchObject({ idToken: null, accessToken: null });
  const stale = await app.request(origin + "/api/v1/connections/google/start", {
    method: "POST",
    headers: { ...headers, cookie },
    body: "{}",
  });
  expect(stale.status).toBe(403);
  expect(await stale.json()).toMatchObject({ error: { code: "verification_required" } });
});

it("reports expired authentication without creating a session", async () => {
  const { location, cookie } = await signIn("expired", { auth_time: now() - 12 * 3600 });
  expect(new URL(location!, origin).searchParams.get("error")).toBe("expired");
  expect((await me(cookie)).status).toBe(401);
});

it("refuses a second subject using the same email, missing approval and stale or incomplete claims", async () => {
  for (const bad of [{ groups: ["/hub-admins"] }, { auth_time: now() + 120 }, { sid: "" }, { mg_rev: "" }]) {
    const { cookie } = await signIn("rejected", bad);
    expect((await me(cookie)).status).toBe(401);
  }
  status = "offline";
  expect((await me((await signIn("offline")).cookie)).status).toBe(401);
  status = active;
  const { cookie } = await member();
  expect((await me((await signIn("other", { sub: "different" })).cookie)).status).toBe(401);
  expect((await me(cookie)).status).toBe(200);
  expect((await getDb().select().from(accounts)).map((row) => row.accountId)).toEqual([sub]);
});

it("uses the reviewed subject, ends old sessions and separates privilege from group grants", async () => {
  const { profile, cookie } = await member();
  const inventory = await mappingTemplate();
  const review = { target: inventory.target, reviewed: true, id: profile.id, subject: sub };
  await expect(staffOperation("superadmin", { ...review, subject: "wrong" })).rejects.toThrow(
    "No matching subject",
  );
  const plan = await staffOperation("superadmin", review);
  await staffOperation("superadmin", review, plan.checksum);
  expect((await me(cookie)).status).toBe(401);
  const unsafe = await signIn("unprotected", { mg_protected: false });
  expect((await me(unsafe.cookie)).status).toBe(401);
  const admin = await member("new");
  expect(admin.profile.role).toBe("superadmin");
  expect(await switchAccess({ issuer, subject: sub })).toBe("superadmin");
  const remove = await staffOperation("member", review);
  await staffOperation("member", review, remove.checksum);
  expect((await me(admin.cookie)).status).toBe(401);
  expect((await member("third")).profile.role).toBe("member");
  await expect(
    staffOperation("map", {
      ...inventory,
      people: inventory.people.map((row) => ({ ...row, reviewed: true })),
      teams: inventory.teams.map((row) => ({ ...row, reviewed: true })),
    }),
  ).rejects.toThrow("fresh installation");
});

it("signs out only the current browser with its own token, never the latest account token", async () => {
  const first = await member();
  const other = await member("two");
  const logout = (site: string) =>
    app.request(origin + "/api/auth/sign-out", {
      method: "POST",
      headers: { ...headers, origin: site, cookie: first.cookie },
      body: "{}",
    });
  expect((await logout("https://elsewhere.example.org")).status).toBe(403);
  const response = await logout(origin);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(cookies(response)).toContain("hub.session_token=");
  expect(await response.json()).toMatchObject({
    url: issuer + "/logout",
    post_logout_redirect_uri: origin + "/sign-in",
    id_token_hint: first.token,
  });
  expect((await me(first.cookie)).status).toBe(401);
  expect((await me(other.cookie)).status).toBe(200);
});

async function logoutToken(extra: Record<string, unknown>, next = false) {
  return new SignJWT({
    sub,
    exp: now() + 120,
    events: { "http://schemas.openid.net/event/backchannel-logout": {} },
    ...extra,
  })
    .setIssuer(issuer)
    .setAudience("hub")
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setProtectedHeader({ alg: next ? "ES256" : "RS256", typ: "logout+jwt", kid: next ? "two" : "one" })
    .sign(next ? nextKey : keys.privateKey);
}

it("signs in and out when IAM signs with another accepted algorithm", async () => {
  const { cookie, location } = await signIn("next", {}, true);
  expect(location).not.toContain("error");
  expect((await me(cookie)).status).toBe(200);
  expect(await notify(await logoutToken({ sid: "next" }, true))).toBe(200);
  expect((await me(cookie)).status).toBe(401);
});

async function notify(token: string) {
  const response = await app.request(origin + "/api/auth/backchannel-logout", {
    method: "POST",
    body: new URLSearchParams({ logout_token: token }),
  });
  return response.status;
}

async function grant(userId: string) {
  const db = getDb();
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: "test",
      registration: "dynamic",
      name: "Test",
      redirectUris: ["https://test.example.org/"],
    })
    .returning();
  const [grant] = await db
    .insert(oauthGrants)
    .values({ clientId: client!.id, userId, redirectUri: "https://test.example.org/" })
    .returning();
  const common = { name: "test", grantId: grant!.id, userId, expiresAt: before(-60) };
  const access = await issueCredential(db, { ...common, kind: "oauth_access" });
  const refresh = await issueCredential(db, { ...common, kind: "oauth_refresh" });
  const service = await issueCredential(db, {
    kind: "service",
    name: "bot",
    userId: null,
    createdById: userId,
    expiresAt: null,
  });
  return { access: access.secret, refresh: refresh.secret, service: service.secret, client: client! };
}

it("keeps a browser signed out when logout lands between admission and session insertion", async () => {
  const other = await member("other");
  const source = directory();
  const admit = source.admit.bind(source);
  const race = vi.spyOn(source, "admit").mockImplementationOnce(async (userId, tokens) => {
    const role = await admit(userId, tokens);
    expect(role).toBe("member");
    expect(await notify(await logoutToken({ sid: "ended" }))).toBe(200);
    return role;
  });
  try {
    const late = await signIn("ended");
    expect(race).toHaveBeenCalledOnce();
    expect((await me(late.cookie)).status).toBe(401);
    expect((await me(other.cookie)).status).toBe(200);
    // Even if the status response from IAM is delayed, this sid is already closed.
    expect((await me((await signIn("ended")).cookie)).status).toBe(401);
    expect((await me(other.cookie)).status).toBe(200);
  } finally {
    race.mockRestore();
  }
});

it("allows small clock differences without extending a browser session", async () => {
  const { cookie } = await member("skew", { auth_time: now() + 10 });
  const [session] = await getDb().select().from(sessions);
  expect(session!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 43_200_000);
  expect((await me(cookie)).status).toBe(200);
  expect((await me((await signIn("future", { auth_time: now() + 60 })).cookie)).status).toBe(401);
});

it("isolates browser logout, revokes subject grants, preserves independent bots and deduplicates events", async () => {
  const db = getDb();
  const first = await member();
  const other = await member("two");
  const { access, refresh, client, service } = await grant(first.profile.id);
  expect(await notify(await logoutToken({ sid: "one", nonce: "bad" }))).toBe(400);
  expect(await notify(await logoutToken({ sid: "one", exp: undefined }))).toBe(400);
  expect(await notify(await logoutToken({ sid: "one", sub: undefined }))).toBe(400);
  expect(await notify(await logoutToken({ sid: "one", events: {} }))).toBe(400);
  expect(await notify(await logoutToken({ sid: "one", sub: "other" }))).toBe(200);
  expect((await me(first.cookie)).status).toBe(200);
  expect(await notify(await logoutToken({ sid: "one" }))).toBe(200);
  expect((await me(first.cookie)).status).toBe(401);
  expect((await me(other.cookie)).status).toBe(200);
  expect(await resolveBearer(db, access)).toBeTruthy();
  const revocation = await logoutToken({});
  expect(await notify(revocation)).toBe(200);
  expect((await me(other.cookie)).status).toBe(401);
  expect(await resolveBearer(db, access)).toBeNull();
  await expect(refreshTokens(db, client, { refresh_token: refresh })).rejects.toThrow("refresh token");
  expect((await db.select().from(oauthGrants))[0]?.revokedAt).toBeTruthy();
  expect(await db.select().from(userTeams)).toHaveLength(0);
  expect(await resolveServiceToken(db, service)).toBeTruthy();
  const fresh = await member("three");
  expect(await notify(revocation)).toBe(200);
  expect((await me(fresh.cookie)).status).toBe(200);
  expect(await resolveBearer(db, access)).toBeNull();
});

async function age(minutes: number) {
  const at = before(minutes);
  await getDb().update(users).set({ roleCheckedAt: at });
  await getDb().update(sessions).set({ nativeCheckedAt: at });
  return at;
}

it("never slides the 15 minute deadline on an outage, then rechecks each browser separately", async () => {
  const db = getDb();
  const first = await member();
  const other = await member("two");
  const { access, client, refresh } = await grant(first.profile.id);
  const then = await age(14);
  status = "offline";
  expect((await me(first.cookie)).status).toBe(200);
  expect(await resolveBearer(db, access)).toBeTruthy();
  expect((await db.select().from(users))[0]?.roleCheckedAt).toEqual(then);
  await age(15);
  expect((await me(first.cookie)).status).toBe(401);
  expect(await switchAccess({ issuer, subject: sub })).toBeNull();
  await expect(resolveBearer(db, access)).rejects.toMatchObject({ status: 401 });
  // No tokens either, but the app keeps its connection.
  const unconfirmed = { status: 503, error: "temporarily_unavailable" };
  await expect(refreshTokens(db, client, { refresh_token: refresh })).rejects.toMatchObject(unconfirmed);
  status = active;
  expect((await me(first.cookie)).status).toBe(200);
  status = { active: false };
  expect((await me(other.cookie)).status).toBe(401);
  expect((await me(first.cookie)).status).toBe(200);
  status = active;
  await age(20);
  const renewal = await refreshTokens(db, client, { refresh_token: refresh });
  expect(await resolveBearer(db, renewal.access_token)).toBeTruthy();
});

it.each([{ ...active, groups: ["/hub"] }, { ...active, revision: "rev-2" }, { active: false }])(
  "revokes stale personal grants after a missed access reduction %j",
  async (changed) => {
    const db = getDb();
    const { cookie, profile } = await member();
    const { access, client, refresh } = await grant(profile.id);
    await age(6);
    status = changed;
    expect(await resolveBearer(db, access)).toBeNull();
    expect((await me(cookie)).status).toBe(401);
    expect(await switchAccess({ issuer, subject: sub })).toBeNull();
    await expect(refreshTokens(db, client, { refresh_token: refresh })).rejects.toThrow("refresh token");
    expect(
      (await db.select().from(credentials).where(eq(credentials.userId, profile.id))).every(
        (row) => row.revokedAt,
      ),
    ).toBe(true);
  },
);

it("checks access before code exchange and keeps background refresh separate from browser activity", async () => {
  const { cookie } = await member();
  const db = getDb();
  const redirectUri = "https://app.example.org/callback";
  const [client] = await db
    .insert(oauthClients)
    .values({ clientId: "ai", registration: "dynamic", name: "Test", redirectUris: [redirectUri] })
    .returning();
  const verifier = "x".repeat(43);
  const [request] = await db
    .insert(oauthRequests)
    .values({
      clientId: client!.id,
      redirectUri,
      expiresAt: before(-5),
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    })
    .returning();
  const decision = await app.request(origin + "/api/v1/agents/requests/" + request!.id, {
    method: "POST",
    headers: { ...headers, cookie },
    body: JSON.stringify({ approve: true }),
  });
  expect(decision.status).toBe(200);
  const redirect = z.object({ redirectUrl: z.url() }).parse(await decision.json());
  const code = new URL(redirect.redirectUrl).searchParams.get("code")!;
  const body = { code, code_verifier: verifier, redirect_uri: redirectUri };
  const then = await age(16);
  status = "offline";
  await expect(exchangeCode(db, client!, body)).rejects.toMatchObject({
    status: 503,
    error: "temporarily_unavailable",
  });
  status = active;
  const tokens = await exchangeCode(db, client!, body);
  expect(await resolveBearer(db, tokens.access_token)).toBeTruthy();
  expect((await db.select().from(sessions))[0]?.nativeCheckedAt).toEqual(then);
  await age(6);
  status = { ...active, revision: "rev-2" };
  await refreshNativeStaff(db, new AbortController().signal);
  expect(await resolveBearer(db, tokens.access_token)).toBeNull();
  expect((await me(cookie)).status).toBe(401);
});
