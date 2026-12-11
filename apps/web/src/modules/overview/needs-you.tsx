import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ExternalLink, ListChecks, Sparkles } from "lucide-react";
import { orderAgenda, standingOf, type AgendaItem } from "@hub/shared/api/agenda";
import type { AgendaPart } from "@/app/modules";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Skeleton } from "@/ui/components/skeleton";
import { EmptyState } from "@/ui/components/states";
import { OverviewCard } from "@/components/overview-card";
import { useLocale, useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useFormatter } from "@/lib/format";
import { useAgenda, useAgendaParts } from "./agenda-api";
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

function DueBadge({ item, today }: { item: AgendaItem; today: string }) {
  const t = useT(messages);
  const standing = standingOf(item, today);
  if (standing === "overdue" && item.due) {
    return <Badge variant="destructive">{t("overdue", { count: daysBetween(item.due, today) })}</Badge>;
  }
  if (standing === "today") return <Badge>{t("dueToday")}</Badge>;
  return null;
}

/** One item of the agenda: what it is, where it belongs, and when it is due. */
export function AgendaRow({ item, part, today }: { item: AgendaItem; part: AgendaPart; today: string }) {
  const format = useFormatter();
  const locale = useLocale();
  const { icon: Icon, Title } = part;
  const details = [part.name[locale], item.ref, item.context, item.at ? format.relative(item.at) : null];
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <span
        className="bg-muted text-muted-foreground grid size-7 shrink-0 place-items-center rounded-md"
        aria-hidden
      >
        <Icon className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <ItemLink item={item}>{Title ? <Title item={item} /> : item.title}</ItemLink>
        <p className="text-muted-foreground truncate text-sm">{details.filter(Boolean).join(" · ")}</p>
        {item.note ? (
          <p className="text-muted-foreground flex gap-1.5 text-sm">
            <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-2">{item.note}</span>
          </p>
        ) : null}
      </div>
      <DueBadge item={item} today={today} />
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
  const locale = useLocale();
  const parts = useAgendaParts();
  const results = useAgenda(parts, 0);
  if (parts.length === 0) return null;

  const loaded = results.flatMap((result, index) =>
    result.data ? [{ part: parts[index]!, data: result.data }] : [],
  );
  const today = loaded[0]?.data.today;
  const partOf = new Map(parts.map((part) => [part.source, part]));
  const items = today
    ? orderAgenda(
        loaded.flatMap(({ data }) => data.items),
        today,
      ).filter((item) => standingOf(item, today) !== "later")
    : [];
  const pending = results.some((result) => result.isPending);
  const failed = results.flatMap((result, index) =>
    result.isError ? [{ part: parts[index]!, retry: result.refetch }] : [],
  );
  const rest = loaded.reduce((sum, { data }) => sum + data.rest, 0);
  const notices = loaded.flatMap(({ part, data }) =>
    data.state !== "ok" && part.State ? [{ part, state: data.state }] : [],
  );

  return (
    <OverviewCard
      id="overview-needs-you"
      title={t("needsYou")}
      hint={t("needsYouHint")}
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
      ) : items.length === 0 && failed.length === 0 ? (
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
          {notices.map(({ part, state }) => {
            const State = part.State!;
            return <State key={part.source} state={state} />;
          })}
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
