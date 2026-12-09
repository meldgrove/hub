import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { verifyLogoutToken } from "./backchannel";

const ISSUER = "http://localhost:8110/realms/hub"; // test/env.ts
const EVENT = { "http://schemas.openid.net/event/backchannel-logout": {} };

let privateKey: CryptoKey;
let keys: ReturnType<typeof createLocalJWKSet>;
let otherKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" }] });
  otherKey = (await generateKeyPair("RS256")).privateKey;
});

function token(claims: JWTPayload, options: { key?: CryptoKey; iat?: number } = {}) {
  const jwt = new SignJWT({ events: EVENT, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1", typ: "logout+jwt" })
    .setIssuer(ISSUER)
    .setAudience("hub")
    .setJti(crypto.randomUUID())
    .setIssuedAt(options.iat);
  return jwt.sign(options.key ?? privateKey);
}

describe("verifyLogoutToken", () => {
  it("accepts a signed logout token and returns its session and subject", async () => {
    expect(await verifyLogoutToken(await token({ sub: "user-1", sid: "session-1" }), keys)).toEqual({
      sub: "user-1",
      sid: "session-1",
    });
    expect(await verifyLogoutToken(await token({ sub: "user-1" }), keys)).toEqual({
      sub: "user-1",
      sid: null,
    });
  });

  it("refuses a token signed by another key", async () => {
    await expect(verifyLogoutToken(await token({ sub: "user-1" }, { key: otherKey }), keys)).rejects.toThrow(
      "The logout token is not valid",
    );
  });

  it("refuses a token for another client or from another issuer", async () => {
    const otherAudience = await new SignJWT({ events: EVENT, sub: "user-1" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience("another-app")
      .setJti("j")
      .setIssuedAt()
      .sign(privateKey);
    await expect(verifyLogoutToken(otherAudience, keys)).rejects.toThrow("The logout token is not valid");
    const otherIssuer = await new SignJWT({ events: EVENT, sub: "user-1" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer("http://evil.example/realms/hub")
      .setAudience("hub")
      .setJti("j")
      .setIssuedAt()
      .sign(privateKey);
    await expect(verifyLogoutToken(otherIssuer, keys)).rejects.toThrow("The logout token is not valid");
  });

  it("refuses an old token", async () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    await expect(verifyLogoutToken(await token({ sub: "user-1" }, { iat: old }), keys)).rejects.toThrow(
      "The logout token is not valid",
    );
  });

  it("refuses tokens without the logout event, with a nonce, or naming nobody", async () => {
    await expect(verifyLogoutToken(await token({ sub: "user-1", events: {} }), keys)).rejects.toThrow(
      "The token is not a logout token",
    );
    await expect(verifyLogoutToken(await token({ sub: "user-1", nonce: "n" }), keys)).rejects.toThrow(
      "The logout token has invalid claims",
    );
    await expect(verifyLogoutToken(await token({}), keys)).rejects.toThrow(
      "The logout token names no session and no person",
    );
  });
});
