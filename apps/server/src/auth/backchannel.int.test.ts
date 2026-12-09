import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { sessions, users } from "../db/schema";
import { createUser, resetDatabase } from "../test/helpers";
import { createApp } from "../http/app";
import { endSessions, resetProviderKeysForTests } from "./backchannel";

const ISSUER = "http://localhost:8110/realms/hub"; // test/env.ts
const EVENT = { "http://schemas.openid.net/event/backchannel-logout": {} };

let privateKey: CryptoKey;
let jwks: { keys: object[] };

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] };
});

beforeEach(async () => {
  await resetDatabase();
  resetProviderKeysForTests();
});

afterEach(() => vi.unstubAllGlobals());

async function session(userId: string, oidcSid: string | null) {
  const [row] = await getDb()
    .insert(sessions)
    .values({ userId, oidcSid, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 3600_000) })
    .returning();
  return row!;
}

async function person(directoryId: string) {
  const user = await createUser("member");
  await getDb().update(users).set({ directoryId }).where(eq(users.id, user.id));
  return user;
}

async function remaining() {
  return (await getDb().select({ id: sessions.id }).from(sessions)).map((row) => row.id).sort();
}

/** The provider's discovery document and keys, as the app fetches them. */
function stubProvider() {
  const mock = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({ issuer: ISSUER, jwks_uri: `${ISSUER}/protocol/openid-connect/certs` });
    }
    if (url === `${ISSUER}/protocol/openid-connect/certs`) return Response.json(jwks);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function logoutToken(claims: Record<string, unknown>) {
  return new SignJWT({ events: EVENT, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1", typ: "logout+jwt" })
    .setIssuer(ISSUER)
    .setAudience("hub")
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .sign(privateKey);
}

async function post(body: URLSearchParams | string) {
  const response = await createApp().request("/api/auth/backchannel-logout", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  return { status: response.status, text: await response.text() };
}

describe("endSessions", () => {
  it("ends only the provider session a token names", async () => {
    const kim = await person("kc-kim");
    const ended = await session(kim.id, "sid-1");
    const other = await session(kim.id, "sid-2");

    expect(await endSessions(getDb(), { sub: "kc-kim", sid: "sid-1" })).toBe(1);
    expect(await remaining()).toEqual([other.id]);
    expect(ended.id).not.toBe(other.id);
  });

  it("ends every session of the person when the token names no session", async () => {
    const kim = await person("kc-kim");
    const sam = await person("kc-sam");
    await session(kim.id, "sid-1");
    await session(kim.id, null);
    const kept = await session(sam.id, "sid-3");

    expect(await endSessions(getDb(), { sub: "kc-kim", sid: null })).toBe(2);
    expect(await remaining()).toEqual([kept.id]);
    expect(await endSessions(getDb(), { sub: "kc-unknown", sid: null })).toBe(0);
  });
});

describe("POST /api/auth/backchannel-logout", () => {
  it("ends the session of a valid logout token", async () => {
    stubProvider();
    const kim = await person("kc-kim");
    await session(kim.id, "sid-1");
    const kept = await session(kim.id, "sid-2");

    const response = await post(
      new URLSearchParams({ logout_token: await logoutToken({ sub: "kc-kim", sid: "sid-1" }) }),
    );

    expect(response.status).toBe(200);
    expect(await remaining()).toEqual([kept.id]);
  });

  it("refuses a missing or invalid token and ends nothing", async () => {
    stubProvider();
    const kim = await person("kc-kim");
    await session(kim.id, "sid-1");

    expect((await post("")).status).toBe(400);
    const forged = (await logoutToken({ sub: "kc-kim", sid: "sid-1" })).replace(/\.[^.]+$/, ".AAAA");
    const response = await post(new URLSearchParams({ logout_token: forged }));
    expect(response.status).toBe(400);
    expect(JSON.parse(response.text)).toEqual({
      error: "invalid_request",
      error_description: "The logout token is not valid",
    });
    expect(await remaining()).toHaveLength(1);
  });
});
