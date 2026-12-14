import type { Meeting } from "@hub/shared/api/overview";

const MINUTE = 60_000;
type Span = { start: number; end: number };
export type Clearing = Span & { before: Span[] };

/** Only times are needed for comparison. Overlapping meetings form one busy interval. */
export function occupied(meetings: Pick<Meeting, "allDay" | "start" | "end">[]): Span[] | null {
  const spans: Span[] = [];
  for (const meeting of meetings) {
    const start = Date.parse(meeting.start);
    const end = Date.parse(meeting.end);
    if (meeting.allDay || !(start < end)) return null;
    spans.push({ start, end });
  }
  const busy: Span[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = busy.at(-1);
    if (last && last.end >= span.start) last.end = Math.max(last.end, span.end);
    else busy.push(span);
  }
  return busy;
}

/**
 * Find the longest newly opened block, including the free time on both sides.
 * Without a following event, stop at the old last booking instead of guessing
 * when the person finishes work. Ignore small shifts in an otherwise free day.
 */
export function findClearing(previous: Span[], current: Span[], now: number): Clearing | null {
  let start = Math.ceil(now / MINUTE) * MINUTE;
  let best: Clearing | null = null;
  const lastEnd = previous.at(-1)?.end;
  if (!lastEnd || lastEnd <= start) return null;
  for (const booking of [...current, { start: lastEnd, end: lastEnd }]) {
    const end = Math.floor(booking.start / MINUTE) * MINUTE;
    if (end - start >= 60 * MINUTE && (!best || end - start > best.end - best.start)) {
      const before = previous
        .filter((span) => span.start < end && span.end > start)
        .map((span) => ({ start: Math.max(span.start, start), end: Math.min(span.end, end) }));
      const gained = before.reduce((total, span) => total + span.end - span.start, 0);
      if (gained >= 15 * MINUTE) best = { start, end, before };
    }
    start = Math.max(start, Math.ceil(booking.end / MINUTE) * MINUTE);
    if (start >= lastEnd) break;
  }
  return best;
}
