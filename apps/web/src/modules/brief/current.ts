import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AgendaItem } from "@hub/shared/api/agenda";
import type { Brief, BriefPoint } from "@hub/shared/api/brief";
import { useNowAt } from "@/hooks/use-now-at";
import { useMeetings } from "@/modules/connections";
import { refreshAgenda, useOverviewAgendaPart } from "@/modules/overview";

export type CurrentPoint = BriefPoint & { email?: AgendaItem };
export type CurrentBrief = Omit<Brief, "points"> & { points: CurrentPoint[]; cleared: boolean };

/** A new reply belongs in the agenda, never under an old instruction. */
function messageFor(point: BriefPoint, emails: AgendaItem[], written: number) {
  return emails.find((item) => {
    if (item.url !== point.url || !item.at) return false;
    return point.receivedAt ? item.at === point.receivedAt : Date.parse(item.at) <= written;
  });
}

/** Keep only points that still apply, using the calendar and inbox already loaded by Overview. */
export function useCurrentBrief(brief: Brief | null | undefined): CurrentBrief | null {
  const client = useQueryClient();
  const calendar = useMeetings({ enabled: false });
  const inbox = useOverviewAgendaPart("gmail");
  const written = brief ? Date.parse(brief.createdAt) : 0;
  const meetings = calendar.data?.state === "ok" ? calendar.data : null;
  const emails = inbox.data?.state === "ok" && inbox.data.today === brief?.date ? inbox.data.items : null;

  // An empty agenda stops polling. An older read can't rule out mail in a new brief.
  const recheck =
    emails &&
    inbox.dataUpdatedAt < written &&
    brief?.points.some((point) => point.kind === "email" && point.url && !messageFor(point, emails, written));
  useEffect(() => {
    if (recheck) void refreshAgenda(client, "gmail");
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
    if (point.kind === "email" && point.url && emails) {
      const email = messageFor(point, emails, written);
      if (email) points.push({ ...point, email });
      else if (recheck) points.push(point);
    } else {
      points.push(point);
    }
  }
  // The original summary can mention any of the removed points.
  const changed = points.length !== brief.points.length;
  return { ...brief, summary: changed ? "" : brief.summary, points, cleared: changed && !points.length };
}
