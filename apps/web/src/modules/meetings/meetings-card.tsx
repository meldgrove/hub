import { Link } from "@tanstack/react-router";
import { NotebookPen } from "lucide-react";
import { Button } from "@meldgrove/ui/button";
import { Skeleton } from "@meldgrove/ui/skeleton";
import { EmptyState, ErrorState } from "@meldgrove/ui/states";
import { useQuietDay } from "@/app/quiet-mode";
import { useClearMonday } from "@/app/modules";
import { OverviewCard } from "@/components/overview-card";
import { useT } from "@/i18n";
import { useMeetingsOverview } from "./api";
import { messages } from "./messages";
import { CalendarNotice, OpenMeetingRow } from "./parts";

function Content({ query }: { query: ReturnType<typeof useMeetingsOverview> }) {
  const t = useT(messages);
  if (query.isPending)
    return (
      <div className="grid gap-3" aria-hidden>
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    );
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { state, toLog } = query.data;
  if (state !== "ok") return <CalendarNotice state={state} />;
  if (toLog.length === 0) return <EmptyState title={t("noneToLog")} description={t("noneToLogHint")} />;
  return (
    <div className="grid gap-4">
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

/** The overview's card: meetings to log. */
export function MeetingsCard() {
  const t = useT(messages);
  const quietDay = useQuietDay();
  const clearMonday = useClearMonday();
  const query = useMeetingsOverview();
  if (clearMonday && query.isSuccess && query.data.state === "ok" && !query.data.toLog.length) return null;
  if (quietDay) {
    if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
    if (!query.data || query.data.state === "ok") return null;
    return (
      <p className="text-sm text-muted-foreground">
        {t("calendarUnavailable")}. {query.data.state !== "unavailable" && t("calendarUnavailableHint")}
      </p>
    );
  }
  return (
    <OverviewCard
      id="overview-meeting-logs"
      title={t("cardTitle")}
      hint={t("cardHint")}
      icon={<NotebookPen />}
    >
      <Content query={query} />
      <div className="mt-4">
        <Button asChild variant="link" className="h-auto p-0">
          <Link to="/meetings">{t("allMeetings")}</Link>
        </Button>
      </div>
    </OverviewCard>
  );
}
