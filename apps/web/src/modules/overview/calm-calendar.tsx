import { useModules } from "@/app/modules";
import { useNowAt } from "@/hooks/use-now-at";
import { useT } from "@/i18n";
import { useMeetings } from "@/modules/connections";
import { calmMessages } from "./calm-messages";

export const MINUTE = 60_000;
const PREP = 5 * MINUTE;

/** Share the meetings cache with Overview. Only watch it for the day pages, timer or open options. */
export function useCalmCalendar(enabled: boolean, startedAt?: number) {
  const t = useT(calmMessages);
  const modules = useModules();
  const calendar = enabled && modules.some((module) => module.id === "connections");
  const meetings = useMeetings({ enabled: calendar, watch: calendar });
  const items =
    calendar && meetings.isSuccess && meetings.data.state === "ok" ? meetings.data.items : undefined;
  const now = useNowAt(
    items?.flatMap((meeting) => (meeting.allDay ? [] : [Date.parse(meeting.start)])) ?? [],
  );
  // Events are sorted by start. Catch a new meeting even if it has already
  // started while the tab was asleep. Never infer a gap from a failed read.
  const next = items?.find(
    (meeting) =>
      !meeting.allDay && Date.parse(meeting.start) > (startedAt ?? now) && Date.parse(meeting.end) > now,
  );
  const limit = next ? Date.parse(next.start) - PREP : Infinity;

  const calendarNotice =
    calendar && !items ? (
      <p className="text-sm text-muted-foreground" role="status">
        {t(meetings.isLoading ? "checking" : "unavailable")}
      </p>
    ) : null;
  return { next, limit, calendarNotice };
}
