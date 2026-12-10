import { describe, expect, it } from "vitest";
import { addWorkingDays, dateIn, isDeadlinePassed, isWorkingDay } from "./calendar";

const ZONE = "Europe/Amsterdam"; // UTC+1 in winter, UTC+2 in summer

describe("isWorkingDay", () => {
  it("is Monday to Friday", () => {
    expect(isWorkingDay("2026-11-06")).toBe(true); // Friday
    expect(isWorkingDay("2026-11-07")).toBe(false); // Saturday
    expect(isWorkingDay("2026-11-08")).toBe(false); // Sunday
    expect(isWorkingDay("2026-12-25")).toBe(true); // a Friday; there is no holiday calendar
  });
});

describe("addWorkingDays", () => {
  it("skips weekends", () => {
    expect(addWorkingDays("2026-11-06", 1)).toBe("2026-11-09"); // Fri + 1 = Mon
    expect(addWorkingDays("2026-11-04", 2)).toBe("2026-11-06");
    expect(addWorkingDays("2026-11-04", 5)).toBe("2026-11-11");
  });

  it("does not count the start day", () => {
    expect(addWorkingDays("2026-11-07", 1)).toBe("2026-11-09"); // Sat + 1 = Mon
  });
});

describe("dateIn", () => {
  it("is the calendar date in the time zone", () => {
    expect(dateIn(new Date("2026-11-09T23:30:00Z"), ZONE)).toBe("2026-11-10");
    expect(dateIn(new Date("2026-11-09T23:30:00Z"), "UTC")).toBe("2026-11-09");
  });
});

describe("isDeadlinePassed", () => {
  it("passes after 23:59 on the deadline date in the time zone", () => {
    // Winter (UTC+1): 2026-11-09 23:59 local is 22:59 UTC.
    expect(isDeadlinePassed("2026-11-09", new Date("2026-11-09T22:58:59Z"), ZONE)).toBe(false);
    expect(isDeadlinePassed("2026-11-09", new Date("2026-11-09T23:00:00Z"), ZONE)).toBe(true);
    // Summer (UTC+2).
    expect(isDeadlinePassed("2026-07-01", new Date("2026-07-01T21:59:00Z"), ZONE)).toBe(false);
    expect(isDeadlinePassed("2026-07-01", new Date("2026-07-01T22:00:00Z"), ZONE)).toBe(true);
  });
});
