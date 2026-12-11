import { Link } from "@tanstack/react-router";
import { NotebookPen, Plus } from "lucide-react";
import type { LogSummary } from "@hub/shared/api/meetings";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { useLogs, useUnlogged } from "./api";
import { messages } from "./messages";
import { CalendarNotice, OpenMeetingRow, useWhen } from "./parts";

function Unlogged() {
  const t = useT(messages);
  const query = useUnlogged();
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data.state !== "ok") return <CalendarNotice state={query.data.state} />;
  if (query.data.items.length === 0)
    return <EmptyState title={t("noneToLog")} description={t("noneToLogHint")} />;
  return (
    <ul className="divide-y" aria-label={t("toLog")}>
      {query.data.items.map((meeting) => (
        <OpenMeetingRow key={meeting.eventId} meeting={meeting} />
      ))}
    </ul>
  );
}

function LogRow({ log }: { log: LogSummary }) {
  const t = useT(messages);
  const when = useWhen();
  const details = [
    when(log.startsAt, log.endsAt),
    t("people", { count: log.attendees }),
    log.decisions > 0 ? t("decisionCount", { count: log.decisions }) : null,
    log.tasks > 0 ? t("taskCount", { count: log.tasks }) : null,
  ].filter(Boolean);
  return (
    <li>
      <Link to="/meetings/$id" params={{ id: log.id }} className="hover:bg-muted/50 block px-4 py-3">
        <p className="font-medium break-words">{log.title}</p>
        <p className="text-muted-foreground text-sm">{details.join(" · ")}</p>
      </Link>
    </li>
  );
}

function Logs() {
  const t = useT(messages);
  const query = useLogs();
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const logs = query.data.pages.flatMap((page) => page.items);
  if (logs.length === 0)
    return <EmptyState icon={<NotebookPen />} title={t("noLogs")} description={t("noLogsHint")} />;
  return (
    <div className="grid gap-3">
      <Card className="py-0">
        <ul className="divide-y" aria-label={t("logs")}>
          {logs.map((log) => (
            <LogRow key={log.id} log={log} />
          ))}
        </ul>
      </Card>
      {query.hasNextPage ? (
        <div>
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? <Spinner /> : null}
            {t("showMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The meeting logs, and the person's meetings that wait for one. */
export function MeetingsPage() {
  const t = useT(messages);
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <Button asChild>
            <Link to="/meetings/new">
              <Plus />
              {t("newLog")}
            </Link>
          </Button>
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("toLog")}</h2>
          </CardTitle>
          <CardDescription>{t("toLogHint")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Unlogged />
        </CardContent>
      </Card>
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">{t("logs")}</h2>
        <Logs />
      </section>
    </Page>
  );
}
