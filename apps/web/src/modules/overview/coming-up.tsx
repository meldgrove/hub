import { orderAgenda, standingOf, type AgendaItem } from "@hub/shared/api/agenda";
import { Card, CardContent } from "@/ui/components/card";
import { Skeleton } from "@/ui/components/skeleton";
import { EmptyState } from "@/ui/components/states";
import { useLocale, useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { AGENDA_DAYS, useAgenda, useAgendaParts } from "./agenda-api";
import { messages } from "./messages";
import { AgendaRow, needsYouToday } from "./needs-you";

type Group = { key: string; items: AgendaItem[] };

/**
 * The items in groups by day, in the agenda's order: what others owe the
 * person and is overdue first, then each day; days without items are left out.
 */
function byDay(items: AgendaItem[], today: string): Group[] {
  const groups: Group[] = [];
  for (const item of orderAgenda(items, today)) {
    const key = standingOf(item, today) === "overdue" ? "overdue" : (item.due ?? today);
    const last = groups.at(-1);
    if (last?.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }
  return groups;
}

/**
 * "Coming up": the next 7 days, only what needs the person: their tasks
 * and steps on the day they are due, meetings that need them (with their
 * prep), and what others owe them ("Waiting for …"). Sources that cannot be read
 * are named under "Needs you today".
 */
export function ComingUpCard() {
  const t = useT(messages);
  const locale = useLocale();
  const format = useFormatter();
  const parts = useAgendaParts();
  const results = useAgenda(parts, AGENDA_DAYS);

  const loaded = results.flatMap((result) => (result.data ? [result.data] : []));
  const today = loaded[0]?.today;
  const partOf = new Map(parts.map((part) => [part.source, part]));
  const groups = today
    ? byDay(
        loaded.flatMap((data) => data.items.filter((item) => !needsYouToday(item, today))),
        today,
      )
    : [];
  const pending = results.some((result) => result.isPending);
  const failed = results.flatMap((result, index) => (result.isError ? [parts[index]!] : []));
  const heading = (key: string) =>
    key === "overdue" ? t("overdueGroup") : key === today ? t("today") : format.dateDay(key);

  return (
    <Card>
      <CardContent className="grid gap-5">
        {today
          ? groups.map((group) => (
              <section key={group.key} aria-labelledby={`coming-up-${group.key}`}>
                <h3 id={`coming-up-${group.key}`} className="text-muted-foreground mb-2 text-sm font-medium">
                  {heading(group.key)}
                </h3>
                <ul className="divide-y">
                  {group.items.map((item) => (
                    <AgendaRow
                      key={`${item.source}:${item.id}`}
                      item={item}
                      part={partOf.get(item.source)!}
                      today={today}
                    />
                  ))}
                </ul>
              </section>
            ))
          : null}
        {pending ? (
          <div className="grid gap-3" aria-hidden>
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : groups.length === 0 && failed.length === 0 ? (
          <EmptyState title={t("nothingComingUp")} description={t("nothingComingUpText")} />
        ) : groups.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("unread", { source: failed.map((part) => part.name[locale]).join(", ") })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
