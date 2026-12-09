import { describe, expect, it } from "vitest";
import { greetingFor } from "./overview-page";

describe("greetingFor", () => {
  it("greets by the hour in the person's time zone", () => {
    // 07:30 UTC is 08:30 in Berlin and 02:30 in New York (winter).
    const now = new Date("2026-12-09T07:30:00Z");
    expect(greetingFor(now, "Europe/Berlin")).toBe("greetingMorning");
    expect(greetingFor(now, "America/New_York")).toBe("greetingEvening");
    expect(greetingFor(new Date("2026-12-09T13:00:00Z"), "Europe/Berlin")).toBe("greetingDay");
    expect(greetingFor(new Date("2026-12-09T18:00:00Z"), "Europe/Berlin")).toBe("greetingEvening");
  });
});
