import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signatureOf, validSignature } from "./hooks";

describe("the GitHub webhook's signature", () => {
  const secret = "a-webhook-secret-for-tests";
  const body = '{"ref":"refs/heads/main"}';

  it("is sha256= and the hex HMAC-SHA256 of the raw body", () => {
    expect(signatureOf(secret, body)).toBe(
      `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    );
    expect(validSignature(secret, signatureOf(secret, body), body)).toBe(true);
  });

  it("refuses a missing, wrong or shortened signature and a changed body", () => {
    const signature = signatureOf(secret, body);
    expect(validSignature(secret, undefined, body)).toBe(false);
    expect(validSignature(secret, "", body)).toBe(false);
    expect(validSignature(secret, signature.slice(0, -1), body)).toBe(false);
    expect(validSignature(secret, signature.replace("sha256=", "sha1="), body)).toBe(false);
    expect(validSignature("another-secret-for-the-tests", signature, body)).toBe(false);
    expect(validSignature(secret, signature, `${body} `)).toBe(false);
  });
});
