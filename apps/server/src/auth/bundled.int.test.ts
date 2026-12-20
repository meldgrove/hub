import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { resolveBearer } from "../agents/credentials";
import { exchangeCode, refreshTokens } from "../agents/oauth/flow";
import { config, resetConfigForTests } from "../config";
import { getDb } from "../db/client";
import { accounts, oauthClients, oauthGrants, oauthRequests, sessions, settings, users } from "../db/schema";
import { AUTHORITY, PILOT_ROSTER, prepareDirectory } from "../directory/access";
import { bundleTemplate, mappingTemplate, staffOperation } from "../directory/commands";
import { assignLocal } from "../directory/local";
import { refreshPilot } from "../directory/pilot";
import { createApp } from "../http/app";
import { switchAccess } from "../switch-access";
import { createUser, resetDatabase } from "../test/helpers";

const issuer = "https://login.example.org";
const origin = "https://hub.example.org";
const iam = "https://iam.example.org";
const token = "b".repeat(64);
const sub = "452";
const sid = "230";
const revision = "23:1";
const request = { issuer, client_id: "hub", sub };
const active = { ...request, active: true, revision, protected: true, groups: [] };
const now = () => Math.floor(Date.now() / 1000);
const headers = { origin, "content-type": "application/json" };
const cookies = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let app: ReturnType<typeof createApp>;
let idToken: string;
let status: unknown;
let roster: unknown;
let lastCheck: unknown;

beforeAll(async () => {
  // Offline transfer refuses even idle clients left by a previous sign-in.
  vi.stubEnv("DATABASE_POOL_SIZE", "1");
  vi.stubEnv("APP_URL", origin);
  vi.stubEnv("OIDC_ISSUER", issuer);
  vi.stubEnv("IAM_ORIGIN", iam);
  vi.stubEnv("IAM_BUNDLED", "1");
  vi.stubEnv("IAM_ZITADEL_TOKEN", token);
  vi.stubEnv("DIRECTORY", "local");
  resetConfigForTests();
  keys = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(keys.publicKey)), alg: "RS256", kid: "one", use: "sig" };
  vi.stubGlobal("fetch", async (input: Request | string | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/auth",
        token_endpoint: issuer + "/token",
        end_session_endpoint: issuer + "/logout",
        jwks_uri: issuer + "/keys",
        id_token_signing_alg_values_supported: ["RS256"],
      });
    if (req.url === issuer + "/keys") return Response.json({ keys: [key] });
    if (req.url === issuer + "/token") {
      const expected = Buffer.from("hub:" + config().OIDC_CLIENT_SECRET).toString("base64");
      if (
        req.headers.get("authorization") !== "Basic " + expected ||
        !new URLSearchParams(await req.text()).get("code_verifier")
      )
        throw new Error("Missing Basic or PKCE");
      return Response.json({
        access_token: "unused",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 900,
      });
    }
    if (
      req.method !== "POST" ||
      req.headers.get("authorization") !== "Bearer " + token ||
      req.redirect !== "error" ||
      req.cache !== "no-store"
    )
      throw new Error("Unsafe IAM request");
    if (req.url === iam + "/api/v1/bundled/roster") return Response.json(roster);
    if (req.url === iam + "/api/v1/bundled/status") {
      lastCheck = await req.json();
      if (status === "offline") throw new Error("No response");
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
  roster = { issuer, subjects: { [sub]: revision } };
  status = active;
  await refreshPilot(getDb());
});

async function login(extra: Record<string, unknown> = {}, expectedError?: string) {
  const start = await app.request(origin + "/api/auth/sign-in/social", {
    method: "POST",
    headers,
    body: JSON.stringify({ provider: "oidc", callbackURL: "/", errorCallbackURL: "/sign-in" }),
  });
  const url = z.object({ url: z.url() }).parse(await start.json()).url;
  const query = new URL(url).searchParams;
  expect(query.get("code_challenge_method")).toBe("S256");
  expect(query.get("scope")?.split(" ").sort()).toEqual(["email", "openid", "profile"]);
  expect(query.get("nonce")).toBeTruthy();
  const callback = new URL(query.get("redirect_uri")!);
  expect(callback.href).toBe(origin + "/api/auth/callback/oidc");
  callback.searchParams.set("code", "one-time");
  callback.searchParams.set("state", query.get("state")!);
  idToken = await new SignJWT({
    iss: issuer,
    aud: "hub",
    iat: now(),
    exp: now() + 600,
    auth_time: now(),
    sub,
    sid,
    nonce: query.get("nonce"),
    email: "person@example.org",
    email_verified: true,
    name: "Person",
    groups: ["/hub-admins"],
    mg_protected: true,
    ...extra,
  })
    .setProtectedHeader({ alg: "RS256", kid: "one" })
    .sign(keys.privateKey);
  const end = await app.request(callback.href, { headers: { cookie: cookies(start) } });
  expect(end.status).toBe(302);
  if (expectedError)
    expect(new URL(end.headers.get("location")!, origin).searchParams.get("error")).toBe(expectedError);
  return cookies(end);
}

const me = (cookie: string) => app.request(origin + "/api/v1/me", { headers: { cookie } });

it("distinguishes IAM downtime, an inactive session and expired authentication", async () => {
  status = "offline";
  expect((await me(await login({}, "unavailable"))).status).toBe(401);
  status = { active: false };
  expect((await me(await login({}, "access_denied"))).status).toBe(401);
  status = active;
  expect((await me(await login({ auth_time: now() - 86400 }, "expired"))).status).toBe(401);
});

async function approve() {
  expect((await me(await login())).status).toBe(401);
  expect(lastCheck).toEqual({ ...request, sid });
  const { target, people } = await mappingTemplate();
  const id = people.find((person) => person.from === sub)!.id;
  const review = { target, subject: sub, reviewed: true, id };
  const { checksum } = await staffOperation("superadmin", review);
  await staffOperation("superadmin", review, checksum);
  return id;
}

it("pins the original installation, blocks mapping and rejects an unpinned populated database", async () => {
  const db = getDb();
  await approve();
  const draft = await mappingTemplate();
  expect(draft.target).toEqual({ issuer, client: "hub", app: origin, bundled: iam, mode: "local" });
  await expect(
    staffOperation("map", { ...draft, people: draft.people.map((p) => ({ ...p, reviewed: true })) }),
  ).rejects.toThrow("fresh installation");
  for (const field of ["IAM_ORIGIN", "APP_URL", "OIDC_ISSUER", "OIDC_CLIENT_ID"]) {
    const value = process.env[field]!;
    vi.stubEnv(field, "https://other.example.org");
    resetConfigForTests();
    await expect(prepareDirectory(db)).rejects.toThrow("fresh installation");
    vi.stubEnv(field, value);
  }
  resetConfigForTests();
  vi.stubEnv("IAM_BUNDLED", "0");
  vi.stubEnv("IAM_ZITADEL_TOKEN", "");
  resetConfigForTests();
  await expect(prepareDirectory(db)).rejects.toThrow();
  const downgrade = await mappingTemplate();
  await expect(
    staffOperation("map", {
      ...downgrade,
      people: downgrade.people.map((p) => ({ ...p, reviewed: true })),
    }),
  ).rejects.toThrow("fresh installation");
  vi.stubEnv("IAM_BUNDLED", "1");
  vi.stubEnv("IAM_ZITADEL_TOKEN", token);
  resetConfigForTests();
  await db.delete(settings).where(eq(settings.key, AUTHORITY));
  await expect(prepareDirectory(db)).rejects.toThrow("fresh installation");
});

it("requires a fresh protected sign-in for the transferred subject even when another person has the same email", async () => {
  vi.stubEnv("IAM_BUNDLED", "0");
  vi.stubEnv("IAM_ZITADEL_TOKEN", "");
  vi.stubEnv("DIRECTORY", "keycloak");
  vi.stubEnv("OIDC_ISSUER", "https://keycloak.example.org/realms/staff");
  resetConfigForTests();
  await resetDatabase();
  const owner = await createUser("superadmin", { email: "person@example.org" });
  vi.stubEnv("IAM_BUNDLED", "1");
  vi.stubEnv("IAM_ZITADEL_TOKEN", token);
  vi.stubEnv("DIRECTORY", "local");
  vi.stubEnv("OIDC_ISSUER", issuer);
  resetConfigForTests();
  const draft = await bundleTemplate();
  const plan = { ...draft, people: draft.people.map((person) => ({ ...person, to: sub, reviewed: true })) };
  roster = { issuer, subjects: { [sub]: revision, "453": "24:2" } };
  const { checksum } = await staffOperation("bundle", plan);
  await staffOperation("bundle", plan, checksum);
  expect(lastCheck).toEqual(request);
  status = { ...active, sub: "453", revision: "24:2" };
  expect((await me(await login({ sub: "453" }))).status).toBe(401);
  status = { ...active, protected: false };
  expect((await me(await login())).status).toBe(401);
  status = active;
  expect(await (await me(await login())).json()).toMatchObject({ id: owner.id, role: "superadmin" });
  expect(await getDb().select().from(users)).toMatchObject([{ id: owner.id, directoryId: sub }]);
});

it("waits for a reviewed invitation and a separate local role, then rechecks group access", async () => {
  vi.stubEnv("IAM_BUNDLED", "0");
  vi.stubEnv("IAM_ZITADEL_TOKEN", "");
  vi.stubEnv("DIRECTORY", "keycloak");
  vi.stubEnv("OIDC_ISSUER", "https://keycloak.example.org/realms/staff");
  resetConfigForTests();
  await resetDatabase();
  const owner = await createUser("superadmin");
  const member = await createUser("member", { email: "person@example.org" });
  vi.stubEnv("IAM_BUNDLED", "1");
  vi.stubEnv("IAM_ZITADEL_TOKEN", token);
  vi.stubEnv("DIRECTORY", "local");
  vi.stubEnv("OIDC_ISSUER", issuer);
  resetConfigForTests();
  const draft = await bundleTemplate();
  const plan = {
    ...draft,
    people: draft.people.map((p) =>
      p.id === owner.id ? { ...p, to: sub, reviewed: true } : { ...p, defer: true, reviewed: true },
    ),
  };
  const transfer = await staffOperation("bundle", plan);
  await staffOperation("bundle", plan, transfer.checksum);
  const db = getDb();
  const subject = "453";
  const rule = "rule:24:0:" + "a".repeat(32) + ":";
  const updateRule = (value: string) => {
    roster = { issuer, subjects: { [sub]: revision, [subject]: value } };
    status = { ...active, sub: subject, revision: value };
    return refreshPilot(db);
  };
  for (const bad of ["rule:24:0:abc:", rule + "extra", rule.slice(0, -1)])
    await expect(updateRule(bad)).rejects.toThrow("Invalid IAM");
  await updateRule(rule);
  const attempt = async () => me(await login({ sub: subject }));
  expect((await attempt()).status).toBe(401);
  const invite = { target: plan.target, id: member.id, from: member.directoryId, subject, reviewed: true };
  const link = await staffOperation("bundle-link", invite);
  await staffOperation("bundle-link", invite, link.checksum);
  expect((await attempt()).status).toBe(401);
  await db.transaction((tx) => assignLocal(tx, null, member.id, { subject, role: "member", teams: [] }));
  const cookie = await login({ sub: subject });
  expect(await (await me(cookie)).json()).toMatchObject({ id: member.id, role: "member" });
  await updateRule(rule + "5");
  expect((await me(cookie)).status).toBe(401);
  expect((await attempt()).status).toBe(401);
  expect(await db.select().from(users).where(eq(users.id, owner.id))).toMatchObject([{ role: "superadmin" }]);
  expect(await db.select().from(users)).toHaveLength(2);
});

it("checks the verified browser and roster before applying a local role and caps it from auth_time", async () => {
  const db = getDb();
  await approve();
  for (const bad of [
    { sid: undefined },
    { sid: "invalid" },
    { nonce: "different" },
    { aud: "other" },
    { azp: "other" },
    { iss: iam },
    { sub: "453" },
    { auth_time: now() - 43200 },
    { auth_time: now() + 100 },
  ])
    expect((await me(await login(bad))).status).toBe(401);
  for (status of [
    "offline",
    { active: false },
    { ...active, protected: false },
    { ...active, groups: null },
    { ...active, issuer: iam },
    { ...active, client_id: "other" },
    { ...active, sub: "453" },
    { ...active, revision: "23:2" },
  ])
    expect((await me(await login())).status).toBe(401);
  expect(await db.select().from(sessions)).toEqual([]);
  status = active;
  const authTime = now() - 8 * 3600;
  const cookie = await login({ auth_time: authTime });
  expect(await (await me(cookie)).json()).toMatchObject({ role: "superadmin" });
  expect((await db.select().from(sessions))[0]).toMatchObject({
    oidcSid: sid,
    nativeRights: revision,
    expiresAt: new Date((authTime + 43200) * 1000),
  });
  expect((await db.select().from(accounts))[0]).toMatchObject({ idToken: null, accessToken: null });
});

async function authorization(cookie: string) {
  const db = getDb();
  const redirectUri = "https://client.example.org/";
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: "test",
      registration: "dynamic",
      name: "Test",
      redirectUris: [redirectUri],
    })
    .returning();
  const verifier = "x".repeat(43);
  const [pending] = await db
    .insert(oauthRequests)
    .values({
      clientId: client!.id,
      redirectUri,
      expiresAt: new Date(Date.now() + 300_000),
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    })
    .returning();
  const consent = () =>
    app.request(origin + "/api/v1/agents/requests/" + pending!.id, {
      method: "POST",
      headers: { ...headers, cookie },
      body: JSON.stringify({ approve: true }),
    });
  const approveCode = async () => {
    const response = await consent();
    expect(response.status).toBe(200);
    expect(lastCheck).toEqual({ ...request, sid });
    const redirect = z.object({ redirectUrl: z.url() }).parse(await response.json());
    const code = new URL(redirect.redirectUrl).searchParams.get("code")!;
    return () => exchangeCode(db, client!, { code, code_verifier: verifier, redirect_uri: redirectUri });
  };
  return { client: client!, consent, approveCode };
}

async function grant(cookie: string) {
  const { client, approveCode } = await authorization(cookie);
  const exchange = await approveCode();
  const tokens = await exchange();
  expect(lastCheck).toEqual(request);
  return {
    access: tokens.access_token,
    renew: () => refreshTokens(getDb(), client, { refresh_token: tokens.refresh_token }),
  };
}

it("checks consent and exchange separately and refuses a changed version between them", async () => {
  await approve();
  const cookie = await login();
  const { consent, approveCode } = await authorization(cookie);
  status = "offline";
  expect((await consent()).status).toBe(401);
  expect(await getDb().select().from(oauthGrants)).toEqual([]);
  status = active;
  const exchange = await approveCode();
  status = "offline";
  await expect(exchange()).rejects.toMatchObject({ status: 503 });
  status = { ...active, revision: "23:2" };
  await expect(exchange()).rejects.toMatchObject({ error: "invalid_grant" });
  expect((await me(cookie)).status).toBe(401);
});

it("still revokes a renewed credential after a refresh token replay", async () => {
  await approve();
  const { renew } = await grant(await login());
  const renewed = await renew();
  expect(await resolveBearer(getDb(), renewed.access_token)).toBeTruthy();
  await expect(renew()).rejects.toMatchObject({ error: "invalid_grant" });
  expect(await resolveBearer(getDb(), renewed.access_token)).toBeNull();
});

async function age(minutes: number) {
  const at = new Date(Date.now() - minutes * 60_000);
  await getDb().update(users).set({ roleCheckedAt: at });
  await getDb().update(sessions).set({ nativeCheckedAt: at });
}

it("keeps the roster, each passkey and personal app access on independent deadlines", async () => {
  const db = getDb();
  await approve();
  const cookie = await login();
  const { access, renew } = await grant(cookie);
  await age(15);
  status = "offline";
  expect((await me(cookie)).status).toBe(401);
  expect(lastCheck).toEqual({ ...request, sid });
  await expect(resolveBearer(db, access)).rejects.toMatchObject({ status: 401 });
  expect(lastCheck).toEqual(request);
  await expect(renew()).rejects.toMatchObject({ status: 503 });
  expect(await switchAccess({ issuer, subject: sub })).toBeNull();
  status = active;
  expect(await resolveBearer(db, access)).toBeTruthy();
  status = "offline";
  expect((await me(cookie)).status).toBe(401);
  status = active;
  expect((await me(cookie)).status).toBe(200);
  await db
    .update(settings)
    .set({ updatedAt: sql`now() - interval '15 minutes'` })
    .where(eq(settings.key, PILOT_ROSTER));
  roster = { issuer: iam, subjects: { [sub]: revision } };
  await expect(refreshPilot(db)).rejects.toThrow();
  expect((await me(cookie)).status).toBe(401);
  expect((await me(await login())).status).toBe(401);
  await expect(resolveBearer(db, access)).rejects.toMatchObject({ status: 401 });
  expect(await switchAccess({ issuer, subject: sub })).toBeNull();
});

it.each(["code", "refresh token"])("keeps the %s of an app while the roster cannot be read", async (kind) => {
  const db = getDb();
  await approve();
  const { client, approveCode } = await authorization(await login());
  let use = await approveCode();
  if (kind === "refresh token") {
    const tokens = await use();
    use = () => refreshTokens(db, client, { refresh_token: tokens.refresh_token });
  }
  await db
    .update(settings)
    .set({ updatedAt: sql`now() - interval '15 minutes'` })
    .where(eq(settings.key, PILOT_ROSTER));
  for (status of ["offline", active])
    await expect(use()).rejects.toMatchObject({ status: 503, error: "temporarily_unavailable" });
  await refreshPilot(db);
  expect(await resolveBearer(db, (await use()).access_token)).toBeTruthy();
});

it.each(["roster", "status"])("rejects grant replacement when %s observes a new revision", async (source) => {
  const db = getDb();
  await approve();
  const cookie = await login();
  const { access, renew } = await grant(cookie);
  expect(await resolveBearer(db, access)).toBeTruthy();
  if (source === "status") {
    status = "offline";
    await expect(renew()).rejects.toMatchObject({ status: 503 });
    status = { ...active, revision: "23:2" };
  } else {
    roster = { issuer, subjects: { [sub]: "23:2" } };
    await refreshPilot(db);
  }
  await expect(renew()).rejects.toThrow("refresh token");
  expect(await resolveBearer(db, access)).toBeNull();
  expect((await me(cookie)).status).toBe(401);
  expect((await db.select().from(users))[0]?.role).toBeNull();
  expect((await db.select().from(oauthGrants))[0]?.revokedAt).toBeTruthy();
});

it("checks ZITADEL's signed logout and closes only the verified browser, even on retry", async () => {
  await approve();
  const first = await login();
  const other = await login({ sid: "231" });
  const event = "http://schemas.openid.net/event/backchannel-logout";
  async function notify(extra: Record<string, unknown>, typ = "JWT") {
    const logout_token = await new SignJWT({
      sub,
      sid,
      iss: issuer,
      aud: "hub",
      exp: now() + 120,
      iat: now(),
      jti: "event",
      events: { [event]: {} },
      ...extra,
    })
      .setProtectedHeader({ alg: "RS256", kid: "one", typ })
      .sign(keys.privateKey);
    return (
      await app.request(origin + "/api/auth/backchannel-logout", {
        method: "POST",
        body: new URLSearchParams({ logout_token }),
      })
    ).status;
  }
  for (const bad of [
    { sid: undefined },
    { sub: undefined },
    { sid: "x" },
    { jti: "" },
    { exp: undefined },
    { events: { [event]: { field: 1 } } },
    { nonce: "x" },
    { iat: now() - 301 },
    { iat: now() + 30 },
    { iss: iam },
    { aud: "other" },
  ])
    expect(await notify(bad)).toBe(400);
  expect(await notify({}, "at+jwt")).toBe(400);
  expect((await me(first)).status).toBe(200);
  expect(await notify({ iat: now() + 3 })).toBe(200);
  expect(await notify({ iat: now() + 3 })).toBe(200);
  expect((await me(first)).status).toBe(401);
  expect((await me(await login())).status).toBe(401);
  expect((await me(other)).status).toBe(200);
});

it("reviews one protected first administrator against the current IAM revision", async () => {
  const request = { subject: sub };
  await expect(staffOperation("bundle-first", request)).rejects.toThrow("attempt Hub sign-in");
  expect((await me(await login())).status).toBe(401);
  status = { ...active, protected: false };
  await expect(staffOperation("bundle-first", request)).rejects.toThrow("protected");
  status = active;
  const dry = await staffOperation("bundle-first", request);
  expect(dry).toMatchObject({
    applied: false,
    first: { subject: sub, target: { issuer, app: origin, bundled: iam } },
  });
  roster = { issuer, subjects: { [sub]: "23:2" } };
  status = { ...active, revision: "23:2" };
  await expect(staffOperation("bundle-first", request, dry.checksum)).rejects.toThrow("dry run");
  await refreshPilot(getDb());
  const { checksum } = await staffOperation("bundle-first", request);
  await staffOperation("bundle-first", request, checksum);
  expect((await me(await login())).status).toBe(200);
  await expect(staffOperation("bundle-first", request)).rejects.toThrow("no assigned roles");
});
