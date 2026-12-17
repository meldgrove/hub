import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AGENDA_SOURCES, type AgendaItem, type AgendaSourceId } from "@hub/shared/api/agenda";
import type { Brief, BriefPoint } from "@hub/shared/api/brief";
import { useNowAt } from "@/hooks/use-now-at";
import { useMeetings } from "@/modules/connections";
import { needsYouToday, refreshAgenda, useOverviewAgenda } from "@/modules/overview";

export type CurrentPoint = BriefPoint & { email?: AgendaItem };
export type CurrentBrief = Omit<Brief, "points"> & { points: CurrentPoint[]; cleared: boolean };

/** A new reply belongs in the agenda, never under an old instruction. */
function messageFor(point: BriefPoint, emails: AgendaItem[], written: number) {
  return emails.find((item) => {
    if (item.url !== point.url || !item.at) return false;
    return point.receivedAt ? item.at === point.receivedAt : Date.parse(item.at) <= written;
  });
}

/** The agenda source that tells whether a point still applies; null when none does. */
function sourceOf(point: BriefPoint): AgendaSourceId | null {
  if (point.kind === "email") return point.url ? "gmail" : null;
  return point.item?.source ?? null;
}

/** Keep only points that still apply, using the calendar and agenda already loaded by Overview. */
export function useCurrentBrief(brief: Brief | null | undefined): CurrentBrief | null {
  const client = useQueryClient();
  const calendar = useMeetings({ enabled: false });
  const agenda = useOverviewAgenda();
  const written = brief ? Date.parse(brief.createdAt) : 0;
  const meetings = calendar.data?.state === "ok" ? calendar.data : null;

  /** The point's row under Needs you today: null when it left, undefined when we can't tell. */
  const rowOf = (point: BriefPoint) => {
    const source = sourceOf(point);
    const part = source && agenda(source).data;
    if (part?.state !== "ok" || part.today !== brief?.date) return undefined;
    const rows = part.items.filter((item) => needsYouToday(item, part.today));
    const row = point.item
      ? rows.find((item) => item.id === point.item!.id)
      : messageFor(point, rows, written);
    return row ?? null;
  };
  // An empty agenda stops polling. An older read can't rule out an item in a new brief.
  const outdated = (point: BriefPoint) =>
    rowOf(point) === null && agenda(sourceOf(point)!).dataUpdatedAt < written;
  const recheck = AGENDA_SOURCES.filter((source) =>
    brief?.points.some((point) => sourceOf(point) === source && outdated(point)),
  ).join();
  useEffect(() => {
    for (const source of AGENDA_SOURCES)
      if (recheck.split(",").includes(source)) void refreshAgenda(client, source);
  }, [client, recheck]);

  // Briefs written before we kept the end time can still match by event link.
  const endOf = (point: BriefPoint) => {
    const event = point.url && meetings?.items.find((meeting) => meeting.url === point.url);
    if (event) return event.allDay ? Infinity : Date.parse(event.end);
    // A missing event only proves cancellation on a complete read of the same day.
    if (point.url && meetings?.completeDay === brief?.date && calendar.dataUpdatedAt >= written) return 0;
    return point.endsAt ? Date.parse(point.endsAt) : Infinity;
  };
  const now = useNowAt(brief?.points.filter((point) => point.kind === "meeting").map(endOf) ?? []);
  if (!brief) return null;

  const points: CurrentPoint[] = [];
  for (const point of brief.points) {
    if (point.kind === "meeting" && endOf(point) <= now) continue;
    const row = rowOf(point);
    if (row === null && !outdated(point)) continue;
    points.push(row?.kind === "email" ? { ...point, email: row } : point);
  }
  // The original summary can mention any of the removed points.
  const changed = points.length !== brief.points.length;
  return { ...brief, summary: changed ? "" : brief.summary, points, cleared: changed && !points.length };
}
