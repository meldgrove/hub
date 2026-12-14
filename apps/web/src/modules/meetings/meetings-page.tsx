import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, NotebookPen, Plus } from "lucide-react";
import { toast } from "sonner";
import type { LogSummary, MeetingSeries, OpenMeeting, SeriesReminder } from "@hub/shared/api/meetings";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@meldgrove/ui/collapsible";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Spinner } from "@meldgrove/ui/spinner";
import { EmptyState, ErrorState, LoadingState } from "@meldgrove/ui/states";
import { Switch } from "@meldgrove/ui/switch";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useLogs, useMeetingAction, useUnlogged } from "./api";
import { messages } from "./messages";
import { CalendarNotice, OpenMeetingRow, useWhen } from "./parts";

function SeriesRow({ series, dates }: { series: MeetingSeries; dates: OpenMeeting[] }) {
  const t = useT(messages);
  const act = useMeetingAction();
  const [saving, setSaving] = useState(false);
  const title = series.title ?? t("untitled");
  const change = async (enabled: boolean) => {
    setSaving(true);
    try {
      await act("put", "/reminders", { eventId: series.eventId, enabled } satisfies SeriesReminder);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="grid gap-3 py-4 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium break-words">{title}</h3>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={series.enabled} disabled={saving} onCheckedChange={change} />
          {t("remindMe")}
          <span className="sr-only"> {title}</span>
        </label>
      </div>
      {dates.length ? (
        <ul className="divide-y" aria-label={title}>
          {dates.map((meeting) => (
            <OpenMeetingRow key={meeting.eventId} meeting={meeting} series={series} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noneToLog")}</p>
      )}
    </section>
  );
}

function Unlogged() {
  const t = useT(messages);
  const query = useUnlogged();
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data.state !== "ok") return <CalendarNotice state={query.data.state} />;
  const { items, series } = query.data;
  if (!items.length && !series.length) return <EmptyState title={t("noneToLog")} />;
  const bySeries = Map.groupBy(items, (meeting) => meeting.seriesId);
  const singles = bySeries.get(null) ?? [];
  return (
    <div className="grid gap-4">
      {singles.length > 0 && (
        <ul className="divide-y" aria-label={t("toLog")}>
          {singles.map((meeting) => (
            <OpenMeetingRow key={meeting.eventId} meeting={meeting} />
          ))}
        </ul>
      )}
      {series.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" className="group -ml-3">
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
              {t("recurring")}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="divide-y">
            {series.map((entry) => (
              <SeriesRow key={entry.id} series={entry} dates={bySeries.get(entry.id) ?? []} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

function LogRow({ log }: { log: LogSummary }) {
  const t = useT(messages);
  const when = useWhen();
  const details = [
    when(log.startsAt, log.endsAt),
    t("people", { count: log.attendees }),
    log.decisions > 0 ? t("decisionCount", { count: log.decisions }) : null,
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
