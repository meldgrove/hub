import { describe, expect, it } from "vitest";
import { diffWords, type DiffPart } from "./diff";

const join = (parts: DiffPart[], kinds: DiffPart["kind"][]) =>
  parts
    .filter((part) => kinds.includes(part.kind))
    .map((part) => part.text)
    .join("");

describe("diffWords", () => {
  it("returns one part for equal texts and none for two empty ones", () => {
    expect(diffWords("same text", "same text")).toEqual([{ kind: "same", text: "same text" }]);
    expect(diffWords("", "")).toEqual([]);
  });

  it("marks changed words and keeps the rest", () => {
    expect(diffWords("We meet on Monday at noon", "We meet on Tuesday at noon")).toEqual([
      { kind: "same", text: "We meet on " },
      { kind: "removed", text: "Monday" },
      { kind: "added", text: "Tuesday" },
      { kind: "same", text: " at noon" },
    ]);
  });

  it("rebuilds both texts from its parts", () => {
    const before = "Use the shared calendar.\n\nBook rooms a week ahead.";
    const after = "Use the team calendar.\n\nBook rooms two days ahead, and cancel early.";
    const parts = diffWords(before, after);
    expect(join(parts, ["same", "removed"])).toBe(before);
    expect(join(parts, ["same", "added"])).toBe(after);
  });

  it("handles added and removed text at the ends", () => {
    expect(diffWords("", "new")).toEqual([{ kind: "added", text: "new" }]);
    expect(diffWords("old", "")).toEqual([{ kind: "removed", text: "old" }]);
    expect(diffWords("a b", "a b c")).toEqual([
      { kind: "same", text: "a b" },
      { kind: "added", text: " c" },
    ]);
  });
});
