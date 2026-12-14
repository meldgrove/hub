import { describe, expect, it } from "vitest";
import { findClearing, occupied } from "./clearing";

const span = (start: number, end: number) => ({ start: start * 60_000, end: end * 60_000 });
const event = (a: number, b: number) => ({
  start: new Date(a * 60_000).toISOString(),
  end: new Date(b * 60_000).toISOString(),
  allDay: false,
});

describe("calendar clearings", () => {
  it("merges overlapping and adjacent bookings and rejects uncertain periods", () => {
    expect(occupied([event(50, 90), event(0, 60), event(90, 110)])).toEqual([span(0, 110)]);
    expect(occupied([{ ...event(0, 1), allDay: true }])).toBeNull();
    expect(occupied([event(20, 10)])).toBeNull();
  });
  it("includes the gaps on both sides, stopping at remaining bookings", () => {
    const old = [span(0, 60), span(120, 180), span(240, 270)];
    expect(findClearing(old, [span(0, 60), span(240, 270)], 0)).toEqual({
      ...span(60, 240),
      before: [span(120, 180)],
    });
    expect(findClearing(old, [span(0, 135), span(240, 270)], 0)).toEqual({
      ...span(135, 240),
      before: [span(135, 180)],
    });
    expect(findClearing(old, old, 0)).toBeNull();
  });
  it("never promises elapsed time or assumes an end to the working day", () => {
    expect(findClearing([span(120, 180)], [], 90 * 60_000)).toEqual({
      ...span(90, 180),
      before: [span(120, 180)],
    });
    expect(findClearing([span(120, 180)], [], 190 * 60_000)).toBeNull();
    expect(findClearing([span(120, 130)], [], 0)).toBeNull();
    expect(findClearing([span(10, 45)], [], 0)).toBeNull();
  });
});
