import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, ListChecks, NotebookPen, Plus, Search, X } from "lucide-react";
import {
  ENTRY_TYPES,
  HOW_DECIDED,
  IMPACTS,
  REVERSIBILITIES,
  STATUS_FILTERS,
  type TimelineItem,
  type TimelineQuery,
} from "@hub/shared/api/logbook";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { EmptyState, ErrorState, LoadingState } from "@meldgrove/ui/states";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Input } from "@meldgrove/ui/input";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@meldgrove/ui/collapsible";
import { useDebounced } from "@/hooks/use-debounced";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useOptions, useTimeline } from "./api";
import { messages } from "./messages";
import { EntryLink, ImpactBadge, StatusBadge, TypeBadge } from "./parts";

function Meta({ item }: { item: TimelineItem }) {
  const t = useT(messages);
  const format = useFormatter();
  const parts: string[] = [];
  if (item.team) parts.push(item.team);
  parts.push(t("by", { name: item.author }));
  if (item.status === "feedback" && item.feedbackDeadline)
    parts.push(t("feedbackUntil", { date: format.date(item.feedbackDeadline) }));
  if (item.status === "objection_round" && item.objectionDeadline)
    parts.push(t("objectionsUntil", { date: format.date(item.objectionDeadline) }));
  if (item.decidedOn && item.type === "decision" && item.status !== "rejected" && item.status !== "withdrawn")
    parts.push(t("decidedOn", { date: format.date(item.decidedOn) }));
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {item.publishedAt ? (
        <time dateTime={item.publishedAt} title={format.dateTime(item.publishedAt)}>
          {format.date(item.publishedAt)}
        </time>
      ) : null}
      {parts.map((part) => (
        <span key={part}>· {part}</span>
      ))}
      {item.editedAt ? <span>· {t("edited")}</span> : null}
    </p>
  );
}

function TimelineCard({ item }: { item: TimelineItem }) {
  return (
    <Card className={item.pinned ? "border-amber-500/60 py-4" : "py-4"}>
      <CardContent className="grid gap-2 px-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <TypeBadge type={item.type} isProposal={item.isProposal} />
          <StatusBadge status={item.status} superseded={item.superseded} />
          <ImpactBadge impact={item.impact} pinned={item.pinned} />
          {item.reversibility === "one_way" ? <OneWayBadge /> : null}
        </div>
        <h2 className="text-base leading-snug">
          <EntryLink number={item.number} title={item.title} />
        </h2>
        <p className="text-sm">{item.summary}</p>
        <Meta item={item} />
        {item.tags.length > 0 || item.affectedTeams.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {item.affectedTeams.map((team) => (
              <Badge key={`team-${team}`} variant="outline" className="text-muted-foreground">
                {team}
              </Badge>
            ))}
            {item.tags.map((tag) => (
              <Badge key={`tag-${tag}`} variant="ghost" className="text-muted-foreground">
                #{tag}
              </Badge>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function OneWayBadge() {
  const t = useT(messages);
  return <Badge variant="outline">{t("one_way")}</Badge>;
}

type Filters = Omit<TimelineQuery, "q" | "page">;
const FILTER_KEYS = [
  "type",
  "status",
  "impact",
  "reversibility",
  "how",
  "team",
  "affected",
  "tag",
  "person",
  "from",
  "to",
] as const satisfies readonly (keyof Filters)[];

function FilterBar(props: { query: TimelineQuery; onChange: (query: TimelineQuery) => void }) {
  const t = useT(messages);
  const options = useOptions().data;
  const { query } = props;
  const set = <K extends keyof Filters>(key: K, value: string) =>
    props.onChange({ ...query, [key]: value || undefined, page: undefined });
  const active = FILTER_KEYS.filter((key) => query[key] !== undefined).length;
  const [open, setOpen] = useState(active > 0);
  const select = (
    key: keyof Filters,
    label: string,
    all: string,
    items: { value: string; label: string }[],
  ) => (
    <NativeSelect
      aria-label={label}
      wrapperClassName="w-full"
      value={(query[key] as string | undefined) ?? ""}
      onChange={(event) => set(key, event.target.value)}
    >
      <NativeSelectOption value="">{all}</NativeSelectOption>
      {items.map((item) => (
        <NativeSelectOption key={item.value} value={item.value}>
          {item.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex flex-wrap items-center gap-2">
        <CollapsibleTrigger asChild>
          <Button variant="outline" size="sm">
            {t("filters")}
            {active > 0 ? <Badge variant="secondary">{active}</Badge> : null}
          </Button>
        </CollapsibleTrigger>
        {active > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => props.onChange({ q: query.q })}>
            <X />
            {t("resetFilters")}
          </Button>
        ) : null}
      </div>
      <CollapsibleContent className="pt-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {select(
            "type",
            t("type"),
            t("allTypes"),
            ENTRY_TYPES.map((type) => ({ value: type, label: t(type) })),
          )}
          {select(
            "status",
            t("status"),
            t("allStatuses"),
            STATUS_FILTERS.map((status) => ({ value: status, label: t(`filter_${status}`) })),
          )}
          {select(
            "impact",
            t("impact"),
            t("allImpacts"),
            IMPACTS.map((impact) => ({ value: impact, label: t(`impact_${impact}`) })),
          )}
          {select(
            "reversibility",
            t("reversibility"),
            t("anyReversibility"),
            REVERSIBILITIES.map((value) => ({ value, label: t(value) })),
          )}
          {select(
            "how",
            t("how"),
            t("anyHow"),
            HOW_DECIDED.map((value) => ({ value, label: t(`how_${value}`) })),
          )}
          {select(
            "team",
            t("team"),
            t("allTeams"),
            (options?.teams ?? []).map((team) => ({ value: team.id, label: team.name })),
          )}
          {select(
            "affected",
            t("affectedTeam"),
            t("anyAffected"),
            (options?.teams ?? []).map((team) => ({ value: team.id, label: team.name })),
          )}
          {select(
            "tag",
            t("tag"),
            t("allTags"),
            (options?.tags ?? []).map((tag) => ({ value: tag.id, label: tag.name })),
          )}
          {select(
            "person",
            t("person"),
            t("anyone"),
            (options?.people ?? []).map((person) => ({ value: person.id, label: person.name })),
          )}
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t("from")}</span>
            <Input
              type="date"
              value={query.from ?? ""}
              onChange={(event) => set("from", event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t("to")}</span>
            <Input type="date" value={query.to ?? ""} onChange={(event) => set("to", event.target.value)} />
          </label>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Every update, decision, learning and proposal, newest first, with recent Large entries on top. */
export function TimelinePage(props: { query: TimelineQuery; onQuery: (query: TimelineQuery) => void }) {
  const t = useT(messages);
  const { query, onQuery } = props;
  const [text, setText] = useState(query.q ?? "");
  const [shown, setShown] = useState(query.q ?? "");
  // Our own (trimmed) search keeps the typed text, with a space typed meanwhile.
  if ((query.q ?? "") !== shown) {
    setShown(query.q ?? "");
    if ((query.q ?? "") !== text.trim()) setText(query.q ?? "");
  }
  const q = useDebounced(text.trim(), 300);
  const settled = q === text.trim();
  useEffect(() => {
    if (settled && q !== (query.q ?? "")) onQuery({ ...query, q: q || undefined, page: undefined });
  }, [settled, q, query, onQuery]);
  const timeline = useTimeline(query);
  const page = query.page ?? 1;
  const filtered = Boolean(query.q) || FILTER_KEYS.some((key) => query[key] !== undefined);

  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/tasks">
                <ListChecks />
                {t("myTasks")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/logbook/propose">
                <Plus />
                {t("propose")}
              </Link>
            </Button>
            <Button asChild>
              <Link to="/logbook/new">
                <NotebookPen />
                {t("logSomething")}
              </Link>
            </Button>
          </>
        }
      />
      <div className="grid gap-3">
        <div className="relative">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            className="pl-8"
            aria-label={t("search")}
            placeholder={t("search")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <FilterBar query={query} onChange={onQuery} />
      </div>
      {timeline.isLoading ? (
        <LoadingState />
      ) : timeline.isError || !timeline.data ? (
        <ErrorState error={timeline.error} onRetry={() => void timeline.refetch()} />
      ) : timeline.data.items.length === 0 ? (
        <EmptyState
          icon={<NotebookPen />}
          title={filtered ? t("emptyFiltered") : t("empty")}
          description={filtered ? t("emptyFilteredHint") : t("emptyHint")}
        />
      ) : (
        <>
          <ol className="grid gap-3" aria-label={t("title")}>
            {timeline.data.items.map((item) => (
              <li key={item.id}>
                <TimelineCard item={item} />
              </li>
            ))}
          </ol>
          {page > 1 || timeline.data.hasMore ? (
            <nav className="flex items-center justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => onQuery({ ...query, page: page - 1 > 1 ? page - 1 : undefined })}
              >
                <ChevronLeft />
                {t("newer")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!timeline.data.hasMore}
                onClick={() => onQuery({ ...query, page: page + 1 })}
              >
                {t("older")}
                <ChevronRight />
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </Page>
  );
}
