import { Link } from "@tanstack/react-router";
import { NotebookPen } from "lucide-react";
import { Button } from "@/ui/components/button";
import { Skeleton } from "@/ui/components/skeleton";
import { EmptyState, ErrorState } from "@/ui/components/states";
import { OverviewCard } from "@/components/overview-card";
import { useT } from "@/i18n";
import { useMeetingsOverview } from "./api";
import { messages } from "./messages";
import { CalendarNotice, OpenMeetingRow } from "./parts";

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
