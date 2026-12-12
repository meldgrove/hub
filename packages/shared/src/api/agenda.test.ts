import { describe, expect, it } from "vitest";
import { orderAgenda, plusDays, standingOf, type AgendaItem } from "./agenda";

const item = (id: string, fields: Partial<AgendaItem> = {}): AgendaItem => ({
  id,
  source: "notion",
  kind: "task",
  action: null,
  count: null,
  title: id,
  ref: null,
  context: null,
  due: null,
  at: null,
  waitingFor: null,
  url: `https://notion.example.org/${id}`,
  note: null,
  ...fields,
});

describe("plusDays", () => {
  it("counts across months and years", () => {
    expect(plusDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(plusDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("standingOf", () => {
  const today = "2026-12-08";
  it("tells overdue, today, waiting, email and later apart", () => {
    expect(standingOf(item("a", { due: "2026-12-07" }), today)).toBe("overdue");
    expect(standingOf(item("b", { due: today }), today)).toBe("today");
    expect(standingOf(item("c", { kind: "step" }), today)).toBe("waiting");
    expect(standingOf(item("d", { kind: "email", source: "gmail" }), today)).toBe("email");
    expect(standingOf(item("e", { due: "2026-12-09" }), today)).toBe("later");
  });
});

describe("orderAgenda", () => {
  it("puts overdue first, then today, waiting, emails (newest first) and later", () => {
    const ordered = orderAgenda(
      [
        item("later", { due: "2026-12-10" }),
        item("old email", { kind: "email", source: "gmail", at: "2026-12-07T18:00:00Z" }),
        item("waiting", { kind: "review", source: "handbook" }),
        item("today", { due: "2026-12-08" }),
        item("new email", { kind: "email", source: "gmail", at: "2026-12-08T07:00:00Z" }),
        item("very overdue", { due: "2026-12-01" }),
        item("overdue", { due: "2026-12-06" }),
        item("sooner", { due: "2026-12-09" }),
      ],
      "2026-12-08",
    );
    expect(ordered.map((entry) => entry.id)).toEqual([
      "very overdue",
      "overdue",
      "today",
      "waiting",
      "new email",
      "old email",
      "sooner",
      "later",
    ]);
  });

  it("puts meetings first on their day, by their start", () => {
    const meeting = (id: string, at: string) =>
      item(id, { kind: "meeting", source: "calendar", due: "2026-12-10", at });
    const ordered = orderAgenda(
      [
        item("N", { due: "2026-12-10" }),
        item("B", { due: "2026-12-10" }),
        meeting("Z", "2026-12-10T08:00:00Z"),
        meeting("A", "2026-12-10T14:00:00Z"),
      ],
      "2026-12-08",
    );
    expect(ordered.map((entry) => entry.id)).toEqual(["Z", "A", "B", "N"]);
  });
});
