import { describe, expect, it } from "vitest";
import { fuse } from "./search";

const ids = (list: { id: string }[]) => list.map((entry) => entry.id);
const of = (...keys: string[]) => keys.map((id) => ({ id }));

describe("fuse", () => {
  const key = (entry: { id: string }) => entry.id;
  const none = () => false;

  it("keeps the full-text order when there are no semantic results", () => {
    const precise = (entry: { id: string }) => entry.id === "c";
    expect(ids(fuse(of("a", "b", "c"), [], key, precise, 10))).toEqual(["a", "b", "c"]);
    expect(ids(fuse(of("a", "b", "c"), [], key, precise, 2))).toEqual(["a", "b"]);
  });

  it("puts documents found both ways first, and each document once; full-text wins a tie", () => {
    expect(ids(fuse(of("a", "b", "c"), of("c", "d"), key, none, 10))).toEqual(["c", "a", "b", "d"]);
  });

  it("keeps precise full-text results (a reference, every word) on top in their order, and cuts at the limit", () => {
    const precise = (entry: { id: string }) => entry.id === "LB-3" || entry.id === "a";
    expect(ids(fuse(of("LB-3", "a", "b"), of("b", "d", "a"), key, precise, 10))).toEqual([
      "LB-3",
      "a",
      "b",
      "d",
    ]);
    expect(ids(fuse(of("LB-3", "a", "b"), of("b", "d", "a"), key, precise, 2))).toEqual(["LB-3", "a"]);
    // A semantic result is never precise, even when the predicate would say so.
    expect(ids(fuse(of("b"), of("a"), key, precise, 10))).toEqual(["b", "a"]);
  });
});
