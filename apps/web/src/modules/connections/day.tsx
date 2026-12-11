import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarDays, CheckSquare, ExternalLink, Mail, Sparkles, Video } from "lucide-react";
import type { Provider } from "@hub/shared/api/connections";
import type { Email, Meeting, SourceState, Task } from "@hub/shared/api/overview";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Skeleton } from "@/ui/components/skeleton";
import { EmptyState, ErrorState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { OverviewCard } from "@/components/overview-card";
import { useTimeZone } from "@/hooks/use-me";
import { ConnectButton } from "./connections-card";
import { useEmails, useMeetings, useTasks } from "./day-api";
import { messages } from "./day-messages";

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

function MeetingRow({ meeting }: { meeting: Meeting }) {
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
    <li className="flex items-start gap-4 py-3 first:pt-0 last:pb-0">
      <div className="text-muted-foreground w-24 shrink-0 text-sm tabular-nums">
        {meeting.allDay ? t("allDay") : `${format.time(meeting.start)}–${format.time(meeting.end)}`}
      </div>
      <div className="min-w-0 flex-1">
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
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <a href={meeting.joinUrl} {...external}>
            <Video aria-hidden />
            {t("join")}
          </a>
        </Button>
      ) : null}
    </li>
  );
}

export function Meetings() {
  const t = useT(messages);
  const query = useMeetings();
  return (
    <SourceView
      provider="google"
      query={query}
      empty={<EmptyState title={t("noMeetings")} description={t("noMeetingsText")} />}
      render={(items: Meeting[]) => (
        <ul className="divide-y">
          {items.map((meeting) => (
            <MeetingRow key={meeting.id} meeting={meeting} />
          ))}
        </ul>
      )}
    />
  );
}

function EmailRow({ email }: { email: Email }) {
  const t = useT(messages);
  const format = useFormatter();
  const sender = email.from.name ?? email.from.email ?? t("unknownSender");
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <a href={email.url} {...external} className="group block min-w-0">
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate font-medium">{sender}</span>
          <time dateTime={email.receivedAt} className="text-muted-foreground shrink-0 text-xs">
            {format.relative(email.receivedAt)}
          </time>
        </div>
        <p className="truncate text-sm group-hover:underline">{email.subject || t("noSubject")}</p>
        {email.reason ? (
          <p className="text-muted-foreground flex gap-1.5 text-sm">
            <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-2">
              <span className="sr-only">{t("reason")} </span>
              {email.reason}
            </span>
          </p>
        ) : email.preview ? (
          <p className="text-muted-foreground line-clamp-2 text-sm">{email.preview}</p>
        ) : null}
      </a>
    </li>
  );
}

export function Emails() {
  const t = useT(messages);
  const query = useEmails();
  return (
    <SourceView
      provider="google"
      query={query}
      empty={<EmptyState title={t("noEmails")} description={t("noEmailsText")} />}
      render={(items: Email[]) => (
        <ul className="divide-y">
          {items.map((email) => (
            <EmailRow key={email.id} email={email} />
          ))}
        </ul>
      )}
    />
  );
}

/** The due date of a task, from a date or a date and time. */
function dueOf(task: Task, today: string): { overdue: boolean; date: string } | null {
  if (!task.due) return null;
  const date = task.due.slice(0, 10);
  return { overdue: date < today, date };
}

function TaskRow({ task, today }: { task: Task; today: string }) {
  const t = useT(messages);
  const format = useFormatter();
  const due = dueOf(task, today);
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
        <Badge variant={due.overdue ? "destructive" : due.date === today ? "default" : "secondary"}>
          {due.date === today ? t("dueToday") : t("due", { date: format.date(due.date) })}
        </Badge>
      ) : null}
    </li>
  );
}

/** Today's date (YYYY-MM-DD) in the person's time zone. */
function todayIn(timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function Tasks({ timeZone }: { timeZone: string | undefined }) {
  const t = useT(messages);
  const query = useTasks();
  const today = todayIn(timeZone);
  const noSources = query.data?.state === "ok" && query.data.sources === 0;
  return (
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
      render={(items: Task[]) => (
        <ul className="divide-y">
          {items.map((task) => (
            <TaskRow key={task.id} task={task} today={today} />
          ))}
        </ul>
      )}
    />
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

export function EmailsCard() {
  const t = useT(messages);
  const pickedBy = useEmails().data?.pickedBy;
  return (
    <OverviewCard
      id="overview-emails"
      title={t("emails")}
      hint={t(pickedBy === "ai" ? "emailsHintAi" : "emailsHint")}
      icon={<Mail />}
    >
      <Emails />
    </OverviewCard>
  );
}

export function TasksCard() {
  const t = useT(messages);
  return (
    <OverviewCard id="overview-tasks" title={t("tasks")} hint={t("tasksHint")} icon={<CheckSquare />}>
      <Tasks timeZone={useTimeZone()} />
    </OverviewCard>
  );
}
