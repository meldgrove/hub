import { describe, expect, it } from "vitest";
import { safeRedirect, signInIssue } from "./sign-in";

describe("safeRedirect", () => {
  it("keeps paths of the app", () => {
    expect(safeRedirect("/projects/P-3?tab=tasks")).toBe("/projects/P-3?tab=tasks");
    expect(safeRedirect(undefined)).toBe("/");
    expect(safeRedirect("/sign-in?redirect=/")).toBe("/");
  });

  it("never leads to another origin", () => {
    for (const target of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
    ]) {
      expect(safeRedirect(target)).toBe("/");
    }
  });
});

describe("sign-in errors", () => {
  it.each([
    ["login_required", null],
    ["interaction_required", null],
    ["consent_required", null],
    ["access_denied", "noAccess"],
    ["state_not_found", "expired"],
    ["state_mismatch", "expired"],
    ["temporarily_unavailable", "unavailable"],
    ["oauth_provider_not_found", "unavailable"],
    ["unexpected provider details", "failed"],
    ["logout", "logout"],
  ])("recognizes %s without echoing provider text", (error, message) => {
    expect(signInIssue(error)).toBe(message);
  });
});
