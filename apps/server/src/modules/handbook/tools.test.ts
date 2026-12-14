import { describe, expect, it } from "vitest";
import { parseRef } from "./tools";

describe("parseRef", () => {
  it("reads a plain reference as <space>/<path>, also for the spaces handbook and s", () => {
    expect(parseRef("it/onboarding/laptop")).toEqual({ space: "it", path: "onboarding/laptop" });
    expect(parseRef("handbook/leave/parental")).toEqual({ space: "handbook", path: "leave/parental" });
    expect(parseRef("s/home")).toEqual({ space: "s", path: "home" });
  });

  it("removes the route from links and URLs", () => {
    expect(parseRef("/handbook/it/onboarding/laptop")).toEqual({ space: "it", path: "onboarding/laptop" });
    expect(parseRef("/s/it/vpn.md")).toEqual({ space: "it", path: "vpn" });
    expect(parseRef("https://hub.example.org/handbook/handbook/leave")).toEqual({
      space: "handbook",
      path: "leave",
    });
  });
});
