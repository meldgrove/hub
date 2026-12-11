import { Link } from "@tanstack/react-router";
import { ListChecks, NotebookPen, Repeat } from "lucide-react";
import type { SeriesToday } from "@hub/shared/api/meetings";
import { Button } from "@/ui/components/button";
import { Skeleton } from "@/ui/components/skeleton";
import { EmptyState, ErrorState } from "@/ui/components/states";
import { OverviewCard } from "@/components/overview-card";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useMeetingsOverview } from "./api";
import { messages } from "./messages";
import { CalendarNotice, OpenMeetingRow } from "./parts";

/** Today's meeting of a series whose last log has open tasks. */
function SeriesRow({ meeting }: { meeting: SeriesToday }) {
  const t = useT(messages);
  const format = useFormatter();
  return (
    <li className="flex items-start gap-4 py-3 first:pt-0 last:pb-0">
      <div className="text-muted-foreground w-14 shrink-0 text-sm tabular-nums">
        {format.time(meeting.start)}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 font-medium break-words">
          <Repeat className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
          {meeting.title ?? t("untitled")}
        </p>
        <Link
          to="/meetings/$id"
          params={{ id: meeting.previous.id }}
          className="text-muted-foreground flex items-center gap-1.5 text-sm hover:underline"
        >
          <ListChecks className="size-3.5 shrink-0" aria-hidden />
          {t("todayOpen", { count: meeting.openTasks })}
        </Link>
      </div>
    </li>
  );
}

function Content() {
  const t = useT(messages);
  const query = useMeetingsOverview();
  if (query.isPending)
    return (
      <div className="grid gap-3" aria-hidden>
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    );
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { state, toLog, today } = query.data;
  if (state !== "ok") return <CalendarNotice state={state} />;
  if (toLog.length === 0 && today.length === 0)
    return <EmptyState title={t("noneToLog")} description={t("noneToLogHint")} />;
  return (
    <div className="grid gap-4">
      {today.length > 0 ? (
        <ul className="divide-y" aria-label={t("previousOpen")}>
          {today.map((meeting) => (
            <SeriesRow key={meeting.eventId} meeting={meeting} />
          ))}
        </ul>
      ) : null}
      {toLog.length > 0 ? (
        <ul className="divide-y" aria-label={t("toLog")}>
          {toLog.map((meeting) => (
            <OpenMeetingRow key={meeting.eventId} meeting={meeting} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The overview's card: meetings to log, and today's series with open tasks. */
export function MeetingsCard() {
  const t = useT(messages);
  return (
    <OverviewCard
      id="overview-meeting-logs"
      title={t("cardTitle")}
      hint={t("cardHint")}
      icon={<NotebookPen />}
    >
      <Content />
      <div className="mt-4">
        <Button asChild variant="link" className="h-auto p-0">
          <Link to="/meetings">{t("allMeetings")}</Link>
        </Button>
      </div>
    </OverviewCard>
  );
}
