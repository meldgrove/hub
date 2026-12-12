import { describe, expect, it } from "vitest";
import { safeRedirect } from "./sign-in";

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
