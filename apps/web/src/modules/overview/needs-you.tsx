import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ExternalLink, ListChecks, Sparkles } from "lucide-react";
import { orderAgenda, standingOf, type AgendaItem } from "@hub/shared/api/agenda";
import { useQuietDay } from "@/app/quiet-mode";
import { useClearMonday, type AgendaPart } from "@/app/modules";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Skeleton } from "@meldgrove/ui/skeleton";
import { EmptyState } from "@meldgrove/ui/states";
import { OverviewCard } from "@/components/overview-card";
import { useLocale, useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useFormatter } from "@/lib/format";
import { AGENDA_DAYS, useAgenda, useAgendaParts } from "./agenda-api";
import { quietMessages } from "./quiet-messages";
import { messages } from "./messages";

/** A path in the Hub, not another site. */
const isOwnPage = (url: string) => url.startsWith("/") && !url.startsWith("//");

/** Whole days from one date (YYYY-MM-DD) to a later one. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function ItemLink({ item, children }: { item: AgendaItem; children: ReactNode }) {
  const className = "font-medium break-words hover:underline";
  if (isOwnPage(item.url)) {
    return (
      <Link to={item.url} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={item.url} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
      <ExternalLink className="text-muted-foreground ml-1 inline size-3" aria-hidden />
    </a>
  );
}

/**
 * Whether an item belongs in "Needs you today": due today or overdue, or
 * waiting without a date. Later meetings are in "Coming up".
 */
export function needsYouToday(item: AgendaItem, today: string): boolean {
  return item.kind !== "meeting" && standingOf(item, today) !== "later";
}

/**
 * Unanswered invitations and due dates appear below the text on phones
 * and at the right on larger screens.
 */
function Badges({ item, today }: { item: AgendaItem; today: string }) {
  const t = useT(messages);
  const standing = standingOf(item, today);
  const unanswered = item.kind === "meeting" && item.action === "answer";
  const due = (standing === "overdue" && item.due) || standing === "today";
  if (!unanswered && !due) return null;
  return (
    <div className="col-start-2 flex flex-wrap gap-1.5 sm:col-start-3 sm:row-start-1 sm:justify-end">
      {unanswered ? <Badge variant="outline">{t("notAnswered")}</Badge> : null}
      {standing === "overdue" && item.due ? (
        <Badge variant="destructive">{t("overdue", { count: daysBetween(item.due, today) })}</Badge>
      ) : standing === "today" ? (
        <Badge>{t("dueToday")}</Badge>
      ) : null}
    </div>
  );
}

/** One item of the agenda: what it is, where it belongs, and when it is due. */
export function AgendaRow({ item, part, today }: { item: AgendaItem; part: AgendaPart; today: string }) {
  const format = useFormatter();
  const locale = useLocale();
  const { icon: Icon, Title, Action, Details } = part;
  // A meeting's start is in its title; for the rest, `at` is when it arrived.
  const arrived = item.at && item.kind !== "meeting" ? format.relative(item.at) : null;
  const details = [part.name[locale], item.ref, item.context, arrived];
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 py-3 first:pt-0 last:pb-0 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span
        className="bg-muted text-muted-foreground grid size-7 shrink-0 place-items-center rounded-md"
        aria-hidden
      >
        <Icon className="size-3.5" />
      </span>
      <div className="min-w-0">
        <ItemLink item={item}>{Title ? <Title item={item} /> : item.title}</ItemLink>
        <p className="text-muted-foreground truncate text-sm">{details.filter(Boolean).join(" · ")}</p>
        {item.note ? (
          <p className="text-muted-foreground flex gap-1.5 text-sm">
            <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-2">{item.note}</span>
          </p>
        ) : null}
      </div>
      <Badges item={item} today={today} />
      {Action ? (
        <div className="col-start-2 sm:col-start-3 sm:row-start-1">
          <Action item={item} />
        </div>
      ) : null}
      {Details ? (
        <div className="col-start-2 min-w-0 sm:col-end-4">
          <Details item={item} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * "Needs you today": every source's items that are due today or overdue,
 * and what waits for the person without a date, in one list. Each source
 * loads on its own; one that fails or is not connected says so below.
 */
export function NeedsYouCard() {
  const t = useT(messages);
  const tc = useT(common);
  const tq = useT(quietMessages);
  const quietDay = useQuietDay();
  const clearMonday = useClearMonday();
  const locale = useLocale();
  const parts = useAgendaParts();
  const results = useAgenda(parts, AGENDA_DAYS, { watch: !quietDay });
  if (parts.length === 0) return null;

  const loaded = results.flatMap((result, index) =>
    result.data ? [{ part: parts[index]!, data: result.data }] : [],
  );
  const today = quietDay ?? loaded[0]?.data.today;
  const partOf = new Map(parts.map((part) => [part.source, part]));
  const items = today
    ? orderAgenda(
        loaded.flatMap(({ data }) => data.items),
        today,
      ).filter((item) => needsYouToday(item, today) && (!quietDay || item.due !== null))
    : [];
  const pending = results.some((result) => result.isPending);
  const failed = results.flatMap((result, index) =>
    result.isError ? [{ part: parts[index]!, retry: result.refetch }] : [],
  );
  const rest = quietDay ? 0 : loaded.reduce((sum, { data }) => sum + data.rest, 0);
  const notices = loaded.flatMap(({ part, data }) =>
    data.state !== "ok" && part.State ? [{ part, state: data.state }] : [],
  );

  const sourceNotices = notices.map(({ part, state }) => {
    const State = part.State!;
    return <State key={part.source} state={state} />;
  });
  if ((quietDay || clearMonday) && !pending && !items.length && !failed.length) {
    if (!rest) return sourceNotices;
    return (
      <Link to="/tasks" className="text-muted-foreground w-fit text-sm hover:underline">
        {t("more", { count: rest })}
      </Link>
    );
  }
  return (
    <OverviewCard
      id="overview-needs-you"
      title={t("needsYou")}
      hint={quietDay ? tq("due") : t("needsYouHint")}
      icon={<ListChecks />}
    >
      {items.length > 0 && today ? (
        <ul className="divide-y">
          {items.map((item) => (
            <AgendaRow
              key={`${item.source}:${item.id}`}
              item={item}
              part={partOf.get(item.source)!}
              today={today}
            />
          ))}
        </ul>
      ) : null}
      {pending ? (
        <div className={items.length > 0 ? "mt-3 grid gap-3" : "grid gap-3"} aria-hidden>
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : !quietDay && items.length === 0 && failed.length === 0 ? (
        <EmptyState title={t("nothing")} description={t("nothingText")} />
      ) : null}
      {failed.length + notices.length > 0 || rest > 0 ? (
        <div className="mt-4 grid gap-2 border-t pt-3 text-sm">
          {failed.map(({ part, retry }) => (
            <div key={part.source} className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("unread", { source: part.name[locale] })}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void retry()}>
                {tc("retry")}
              </Button>
            </div>
          ))}
          {sourceNotices}
          {rest > 0 ? (
            <Link to="/tasks" className="text-muted-foreground w-fit hover:underline">
              {t("more", { count: rest })}
            </Link>
          ) : null}
        </div>
      ) : null}
    </OverviewCard>
  );
}
