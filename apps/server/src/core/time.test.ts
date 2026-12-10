import { describe, expect, it } from "vitest";
import { dateIn, dayBounds, startOfDate, zoneOrUtc } from "./time";

describe("time", () => {
  it("finds the date in a time zone", () => {
    const instant = new Date("2026-12-09T23:30:00Z");
    expect(dateIn(instant, "UTC")).toBe("2026-12-09");
    expect(dateIn(instant, "Europe/Berlin")).toBe("2026-12-10");
    expect(dateIn(instant, "America/New_York")).toBe("2026-12-09");
  });

  it("finds the start of a date", () => {
    expect(startOfDate("2026-12-10", "Europe/Berlin").toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(startOfDate("2026-07-10", "Europe/Berlin").toISOString()).toBe("2026-07-09T22:00:00.000Z");
    expect(startOfDate("2026-12-10", "Asia/Kolkata").toISOString()).toBe("2026-12-09T18:30:00.000Z");
  });

  it("has 23 and 25 hour days when the clocks change", () => {
    const spring = dayBounds(new Date("2026-03-29T10:00:00Z"), "Europe/Berlin");
    expect(spring.start.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(spring.end.toISOString()).toBe("2026-03-29T22:00:00.000Z");
    const autumn = dayBounds(new Date("2026-10-25T10:00:00Z"), "Europe/Berlin");
    expect(autumn.end.getTime() - autumn.start.getTime()).toBe(25 * 3600_000);
  });

  it("falls back to UTC for unknown zones", () => {
    expect(zoneOrUtc("Mars/Olympus")).toBe("UTC");
    expect(zoneOrUtc(null)).toBe("UTC");
    expect(zoneOrUtc("Europe/Berlin")).toBe("Europe/Berlin");
  });
});
