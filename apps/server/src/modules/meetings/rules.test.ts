import { describe, expect, it } from "vitest";
import {
  askSince,
  calendarKeyOf,
  canDeleteLog,
  canEditLog,
  isLoggable,
  isWritten,
  monthsBefore,
  seriesKeyOf,
} from "./rules";

const meeting = {
  allDay: false,
  private: false,
  response: "accepted",
  attendees: [
    { email: "kim@example.org", name: null, self: true },
    { email: "lea@example.org", name: null, self: false },
  ],
};

describe("meetings to log", () => {
  it("are meetings with someone else, not all day, declined or private", () => {
    expect(isLoggable(meeting)).toBe(true);
    expect(isLoggable({ ...meeting, attendees: meeting.attendees.slice(0, 1) })).toBe(false);
    expect(isLoggable({ ...meeting, attendees: [] })).toBe(false);
    expect(isLoggable({ ...meeting, allDay: true })).toBe(false);
    expect(isLoggable({ ...meeting, private: true })).toBe(false);
    expect(isLoggable({ ...meeting, response: "declined" })).toBe(false);
    expect(isLoggable({ ...meeting, response: "needsAction" })).toBe(true);
  });

  it("wait two working days", () => {
    // Monday asks back to Thursday, Tuesday to Friday, Wednesday to Monday.
    expect(askSince("2026-12-07")).toBe("2026-12-03");
    expect(askSince("2026-12-08")).toBe("2026-12-04");
    expect(askSince("2026-12-09")).toBe("2026-12-07");
    expect(askSince("2026-12-10")).toBe("2026-12-08");
    // A Saturday meeting is asked about on Monday and Tuesday.
    expect(askSince("2026-12-14") <= "2026-12-12").toBe(true);
    expect(askSince("2026-12-16") <= "2026-12-12").toBe(false);
  });

  it("count as written once they have notes, a decision or a task", () => {
    const empty = { notes: "", transcript: false, decisions: 0, tasks: 0 };
    expect(isWritten({ ...empty, notes: " \n" })).toBe(false);
    expect(isWritten({ ...empty, notes: "x" })).toBe(true);
    expect(isWritten({ ...empty, transcript: true })).toBe(true);
    expect(isWritten({ ...empty, decisions: 1 })).toBe(true);
    expect(isWritten({ ...empty, tasks: 1 })).toBe(true);
  });
});

describe("a meeting's key", () => {
  it("is the same in every calendar, also for a moved meeting of a series", () => {
    const kim = { id: "a", uid: "weekly@google.com", originalStart: "2026-12-10T14:00:00+01:00", start: "x" };
    const lea = { id: "b", uid: "weekly@google.com", originalStart: "2026-12-10T13:00:00Z", start: "y" };
    expect(calendarKeyOf(kim)).toBe("weekly@google.com|2026-12-10T13:00:00.000Z");
    expect(calendarKeyOf(lea)).toBe(calendarKeyOf(kim));
    expect(calendarKeyOf({ id: "c", uid: null, originalStart: null, start: "2026-12-10T09:00:00Z" })).toBe(
      "c|2026-12-10T09:00:00.000Z",
    );
    expect(seriesKeyOf({ recurring: true, uid: "weekly@google.com" })).toBe("weekly@google.com");
    expect(seriesKeyOf({ recurring: false, uid: "single@google.com" })).toBeNull();
  });
});

describe("who changes a log", () => {
  const log = { createdBy: "kim", attendeeIds: ["kim", "lea", null] };
  it("is whoever started it and the meeting's people of the Hub; admins and they delete it", () => {
    expect(canEditLog("lea", log)).toBe(true);
    expect(canEditLog("ola", log)).toBe(false);
    expect(canEditLog("ola", { createdBy: "ola", attendeeIds: [] })).toBe(true);
    expect(canDeleteLog({ personId: "lea", isAdmin: false }, log)).toBe(false);
    expect(canDeleteLog({ personId: "kim", isAdmin: false }, log)).toBe(true);
    expect(canDeleteLog({ personId: "ada", isAdmin: true }, log)).toBe(true);
  });
});

describe("monthsBefore", () => {
  it("goes back whole months, to the last day of a shorter month", () => {
    expect(monthsBefore(new Date("2027-03-31T10:00:00Z"), 1).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(monthsBefore(new Date("2027-03-15T10:00:00Z"), 1).toISOString()).toBe("2027-02-15T10:00:00.000Z");
    expect(monthsBefore(new Date("2027-01-31T00:00:00Z"), 13).toISOString()).toBe("2025-12-31T00:00:00.000Z");
  });
});
