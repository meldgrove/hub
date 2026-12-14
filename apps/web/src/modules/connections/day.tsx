import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarDays, ExternalLink, Video } from "lucide-react";
import { toast } from "sonner";
import type { AgendaItem } from "@hub/shared/api/agenda";
import type { Provider } from "@hub/shared/api/connections";
import { remainingMeetings, type Meeting, type SourceState, type Task } from "@hub/shared/api/overview";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Skeleton } from "@meldgrove/ui/skeleton";
import { EmptyState, ErrorState } from "@meldgrove/ui/states";
import { useT } from "@/i18n";
import { useQuietDay } from "@/app/quiet-mode";
import { useClearMonday } from "@/app/modules";
import { dayInZone, useFormatter } from "@/lib/format";
import { OverviewCard } from "@/components/overview-card";
import { TasksSection } from "@/components/tasks-section";
import { useTimeZone } from "@/hooks/use-me";
import { useNowAt } from "@/hooks/use-now-at";
import { ConnectButton } from "./connections-card";
import { useDismissEmail, useMeetings, useTasks } from "./day-api";
import { messages } from "./day-messages";
import { MeetingPrep } from "./prep";

function Loading() {
  return (
    <div className="grid gap-3" aria-hidden>
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  );
}

/** Why a source shows nothing, and what the person can do about it. */
function StateNotice({ state, provider }: { state: Exclude<SourceState, "ok">; provider: Provider }) {
  const t = useT(messages);
  const name = provider === "google" ? "Google" : "Notion";
  switch (state) {
    case "unavailable":
      return <EmptyState title={t("unavailable", { provider: name })} description={t("unavailableText")} />;
    case "not_connected":
      return (
        <EmptyState
          title={t("notConnected", { provider: name })}
          description={t(provider === "google" ? "notConnectedGoogle" : "notConnectedNotion")}
          action={<ConnectButton provider={provider} />}
        />
      );
    case "reconnect":
      return (
        <EmptyState
          title={t("reconnect", { provider: name })}
          description={t("reconnectText")}
          action={<ConnectButton provider={provider} again />}
        />
      );
    case "missing_permission":
      return (
        <EmptyState
          title={t("missingPermission")}
          description={t("missingPermissionText", { provider: name })}
          action={<ConnectButton provider={provider} again />}
        />
      );
  }
}

/** Loading, error, state and empty handling shared by the sources. */
function SourceView<T>(props: {
  provider: Provider;
  query: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
    data?: { state: SourceState; items: T[] };
  };
  empty: ReactNode;
  render: (items: T[]) => ReactNode;
}) {
  const { query } = props;
  if (query.isPending) return <Loading />;
  if (query.isError || !query.data)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data.state !== "ok") return <StateNotice state={query.data.state} provider={props.provider} />;
  if (query.data.items.length === 0) return <>{props.empty}</>;
  return <>{props.render(query.data.items)}</>;
}

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

function MeetingRow({ meeting, next, quiet = false }: { meeting: Meeting; next: boolean; quiet?: boolean }) {
  const t = useT(messages);
  const format = useFormatter();
  const title = meeting.title ?? t("noTitle");
  const details = [
    meeting.location,
    meeting.attendees > 1 ? t("attendees", { count: meeting.attendees }) : null,
    meeting.response === "needsAction" ? t("notAnswered") : null,
    meeting.response === "tentative" ? t("tentative") : null,
  ].filter(Boolean);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:gap-y-0">
      <div className="text-muted-foreground self-center text-sm tabular-nums sm:self-start">
        {meeting.allDay ? t("allDay") : `${format.time(meeting.start)}–${format.time(meeting.end)}`}
      </div>
      <div className="col-span-full row-start-2 min-w-0 sm:col-span-1 sm:row-start-auto">
        {meeting.url ? (
          <a href={meeting.url} {...external} className="font-medium break-words hover:underline">
            {title}
          </a>
        ) : (
          <span className="font-medium break-words">{title}</span>
        )}
        {details.length > 0 ? (
          <p className="text-muted-foreground truncate text-sm">{details.join(" · ")}</p>
        ) : null}
      </div>
      {meeting.joinUrl ? (
        <Button asChild variant="outline" size="sm">
          <a href={meeting.joinUrl} {...external}>
            <Video aria-hidden />
            {t("join")}
          </a>
        </Button>
      ) : null}
      {/* Under the meeting; on a phone across the whole row. */}
      {meeting.withOthers ? (
        <div className="col-span-full min-w-0 sm:col-start-2">
          <MeetingPrep id={meeting.id} open={next} eager={!quiet} />
        </div>
      ) : null}
    </li>
  );
}

/** Only fetch meeting prep on demand in quiet mode. */
export function NextMeeting({ meeting }: { meeting: Meeting }) {
  return (
    <ul>
      <MeetingRow meeting={meeting} next={false} quiet />
    </ul>
  );
}

export function Meetings() {
  const t = useT(messages);
  const query = useMeetings();
  const now = useNowAt(
    query.data?.items.flatMap((item) => (item.allDay ? [] : [Date.parse(item.end)])) ?? [],
  );
  return (
    <SourceView
      provider="google"
      query={query}
      empty={<EmptyState title={t("noMeetings")} description={t("noMeetingsText")} />}
      render={(items: Meeting[]) => {
        // Keep the full day in the shared cache for the open-time comparison.
        const remaining = remainingMeetings(items, now);
        if (!remaining.length) return <p className="text-muted-foreground text-sm">{t("noMoreMeetings")}</p>;
        const next = remaining.find((meeting) => !meeting.allDay && meeting.withOthers);
        return (
          <ul className="divide-y">
            {remaining.map((meeting) => (
              <MeetingRow key={meeting.id} meeting={meeting} next={meeting === next} />
            ))}
          </ul>
        );
      }}
    />
  );
}

/** The due date of a task, from a date or a date and time. */
function dueOf(task: Task, timeZone?: string): string | null {
  if (!task.due) return null;
  return task.due.length > 10 ? dayInZone(timeZone, new Date(task.due)) : task.due;
}

function TaskRow({ task, today, due }: { task: Task; today: string; due: string | null }) {
  const t = useT(messages);
  const format = useFormatter();
  return (
    <li className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <a href={task.url} {...external} className="font-medium break-words hover:underline">
          {task.title}
          <ExternalLink className="text-muted-foreground ml-1 inline size-3" aria-hidden />
        </a>
        <p className="text-muted-foreground truncate text-sm">
          {[task.source, task.status].filter(Boolean).join(" · ")}
        </p>
      </div>
      {due ? (
        <Badge variant={due < today ? "destructive" : due === today ? "default" : "secondary"}>
          {due === today ? t("dueToday") : t("due", { date: format.date(due) })}
        </Badge>
      ) : null}
    </li>
  );
}

export function Tasks({ timeZone }: { timeZone: string | undefined }) {
  const t = useT(messages);
  const query = useTasks();
  const quietDay = useQuietDay();
  const today = quietDay ?? dayInZone(timeZone);
  const noSources = query.data?.state === "ok" && query.data.sources === 0;
  const items = (query.data?.items ?? [])
    .map((task) => ({ task, due: dueOf(task, timeZone) }))
    .filter(({ due }) => !quietDay || (due !== null && due <= quietDay));
  if (quietDay && query.isSuccess && !items.length) {
    const { state } = query.data;
    if (state === "unavailable")
      return <p className="text-sm text-muted-foreground">{t("unavailable", { provider: "Notion" })}</p>;
    if (state !== "ok") return <NotionState state={state} />;
    if (!noSources) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        {t("noTaskDatabases")}
        <ConnectButton provider="notion" size="sm" variant="outline" again />
      </div>
    );
  }
  return (
    <TasksSection title={t("notionTasks")}>
      <Card className="py-4">
        <CardContent className="px-4">
          <SourceView
            provider="notion"
            query={query}
            empty={
              noSources ? (
                <EmptyState
                  title={t("noTaskDatabases")}
                  description={t("noTaskDatabasesText")}
                  action={<ConnectButton provider="notion" variant="outline" again />}
                />
              ) : (
                <EmptyState title={t("noTasks")} description={t("noTasksText")} />
              )
            }
            render={() => (
              <ul className="divide-y">
                {items.map(({ task, due }) => (
                  <TaskRow key={task.id} task={task} today={today} due={due} />
                ))}
              </ul>
            )}
          />
        </CardContent>
      </Card>
    </TasksSection>
  );
}

/** A link to the connected accounts in My settings. */
export function ManageAccountsLink() {
  const t = useT(messages);
  return (
    <Link to="/settings" hash="connections" className="text-muted-foreground text-sm hover:underline">
      {t("manageAccounts")}
    </Link>
  );
}

/** The overview's cards: the person's day from their accounts. */
export function MeetingsCard() {
  const t = useT(messages);
  const quietDay = useQuietDay();
  const clearMonday = useClearMonday();
  if (quietDay || clearMonday) return null;
  return (
    <OverviewCard
      id="overview-meetings"
      title={t("meetings")}
      hint={t("meetingsHint")}
      icon={<CalendarDays />}
    >
      <Meetings />
    </OverviewCard>
  );
}

/** The section on My tasks: every open Notion task, also those without a due date. */
export function NotionTasks() {
  return <Tasks timeZone={useTimeZone()} />;
}

/** An email's first line in the agenda: its subject. */
export function EmailTitle({ item }: { item: AgendaItem }) {
  const t = useT(messages);
  return <>{item.title || t("noSubject")}</>;
}

export function DismissEmailButton({ item }: { item: AgendaItem }) {
  const t = useT(messages);
  const dismiss = useDismissEmail();
  const receivedAt = item.at;
  if (!receivedAt) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="text-muted-foreground"
      aria-label={t("dismissEmail", { subject: item.title || t("noSubject") })}
      title={t("dismissHint")}
      disabled={dismiss.isPending}
      onClick={() =>
        dismiss.mutate(
          { threadId: item.id, receivedAt },
          {
            onSuccess: () => toast.success(t("dismissed")),
            onError: () => toast.error(t("dismissFailed")),
          },
        )
      }
    >
      {t("dismiss")}
    </Button>
  );
}

/** An invitation's first line in the agenda: its title and when it starts. */
export function MeetingTitle({ item }: { item: AgendaItem }) {
  const t = useT(messages);
  const format = useFormatter();
  return <>{`${item.title || t("noTitle")}, ${item.at ? format.time(item.at) : t("allDay")}`}</>;
}

/** Below "Needs you today" when Notion cannot be read: how to connect it. */
export function NotionState({ state }: { state: Exclude<SourceState, "ok"> }) {
  const t = useT(messages);
  if (state === "unavailable") return null;
  const again = state !== "not_connected";
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{t(again ? "agendaNotionAgain" : "agendaNotion")}</span>
      <ConnectButton provider="notion" variant="outline" size="sm" again={again} />
    </div>
  );
}

/**
 * Below "Needs you today" when Gmail may not be read. Google that is not
 * connected (or needs connecting again) shows in the meetings card already.
 */
export function GmailState({ state }: { state: Exclude<SourceState, "ok"> }) {
  const t = useT(messages);
  if (state !== "missing_permission") return null;
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{t("agendaGmail")}</span>
      <ConnectButton provider="google" variant="outline" size="sm" again />
    </div>
  );
}
