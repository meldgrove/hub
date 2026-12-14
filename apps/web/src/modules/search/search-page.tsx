import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileSearch, Search, Sparkles, X } from "lucide-react";
import { isExternalPath, type MemberHit, type SearchFilters } from "@hub/shared/api/search";
import { useAllModules } from "@/app/modules";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { EmptyState, ErrorState, LoadingState } from "@meldgrove/ui/states";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Input } from "@meldgrove/ui/input";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { useDebounced } from "@/hooks/use-debounced";
import { useLocale, useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { RESULT_LIMIT, useSearch, useSearchOptions } from "./api";
import { Highlighted } from "./highlight";
import { messages } from "./messages";

export type SearchParams = SearchFilters & { q?: string };

function useLabels() {
  const locale = useLocale();
  const t = useT(messages);
  const modules = useAllModules();
  return {
    source: (id: string) => modules.find((module) => module.id === id)?.name?.[locale] ?? id,
    type: (type: string) => {
      switch (type) {
        case "decision":
        case "update":
        case "learning":
        case "meeting":
        case "page":
          return t(type);
        default:
          // Handbook spaces can define their own page types.
          return type.replaceAll("-", " ");
      }
    },
  };
}

// Update the native field synchronously. Waiting for the URL to change
// between keystrokes resets the year while someone is typing it.
function DateFilter(props: { value: string; min?: string; max?: string; onChange: (day: string) => void }) {
  const [day, setDay] = useState(props.value);
  useEffect(() => setDay(props.value), [props.value]);
  return (
    <Input
      type="date"
      value={day}
      min={props.min}
      max={props.max}
      onChange={(event) => {
        const next = event.target.value;
        setDay(next);
        props.onChange(next);
      }}
    />
  );
}

function Filters({ filters, onChange }: { filters: SearchFilters; onChange: (next: SearchFilters) => void }) {
  const t = useT(messages);
  const labels = useLabels();
  const { data, isError, error, refetch } = useSearchOptions();
  const set = (key: keyof SearchFilters, value: string) =>
    onChange({ ...filters, [key]: value || undefined });
  const select = (key: "source" | "type" | "team", all: string, choices: { id: string; name: string }[]) => (
    <label className="grid min-w-0 gap-1 text-xs">
      <span className="text-muted-foreground">{t(key)}</span>
      <NativeSelect
        wrapperClassName="w-full min-w-0"
        value={filters[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
      >
        <NativeSelectOption value="">{all}</NativeSelectOption>
        {filters[key] && !choices.some(({ id }) => id === filters[key]) ? (
          <NativeSelectOption value={filters[key]} disabled>
            {t("unavailable")}
          </NativeSelectOption>
        ) : null}
        {choices.map(({ id, name }) => (
          <NativeSelectOption key={id} value={id}>
            {name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {select(
          "source",
          t("allSources"),
          (data?.sources ?? []).map((id) => ({ id, name: labels.source(id) })),
        )}
        {select(
          "type",
          t("allTypes"),
          (data?.types ?? []).map((id) => ({ id, name: labels.type(id) })),
        )}
        <div className="col-span-2 sm:col-span-1">{select("team", t("allTeams"), data?.teams ?? [])}</div>
        {(["from", "to"] as const).map((key) => (
          <label key={key} className="grid min-w-0 gap-1 text-xs">
            <span className="text-muted-foreground">{t(key)}</span>
            <DateFilter
              value={filters[key] ?? ""}
              min={key === "to" ? filters.from : undefined}
              max={key === "from" ? filters.to : undefined}
              onChange={(day) => set(key, day)}
            />
          </label>
        ))}
      </div>
      {isError ? <ErrorState error={error} onRetry={() => void refetch()} /> : null}
    </>
  );
}

function Result({ hit }: { hit: MemberHit }) {
  const t = useT(messages);
  const labels = useLabels();
  const format = useFormatter();
  const current = hit.replaced?.current;
  return (
    <Card className="py-4">
      <CardContent className="grid gap-2 px-4 wrap-anywhere">
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="secondary">{labels.source(hit.source)}</Badge>
          <span>{labels.type(hit.type)}</span>
          {hit.ref ? <span className="font-mono">{hit.ref}</span> : null}
          {hit.date ? (
            <time dateTime={hit.date} className="ml-auto">
              {format.dateTime(hit.date)}
            </time>
          ) : null}
        </div>
        {hit.replaced ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="destructive">{t("replaced")}</Badge>
            {current ? (
              <Link to={current.path} className="font-medium underline underline-offset-4">
                {t("current", { ref: current.ref })}
              </Link>
            ) : null}
          </div>
        ) : null}
        {isExternalPath(hit.path) ? (
          <a
            href={hit.path}
            target="_blank"
            rel="noreferrer"
            className="w-fit font-medium underline-offset-4 hover:underline"
          >
            {hit.title}
          </a>
        ) : (
          <Link to={hit.path} className="w-fit font-medium underline-offset-4 hover:underline">
            {hit.title}
          </Link>
        )}
        {hit.snippet ? (
          <p className="text-muted-foreground text-sm">
            <Highlighted text={hit.snippet} />
          </p>
        ) : null}
        <p className="text-muted-foreground flex items-center gap-1 text-xs">
          {hit.match === "meaning" || hit.match === "both" ? (
            <Sparkles className="size-3.5" aria-hidden />
          ) : null}
          {t(hit.match)}
        </p>
      </CardContent>
    </Card>
  );
}

/** Search across the Hub: the "Show all results" of the frame's search. */
export function SearchPage({
  query,
  onSearch,
}: {
  query: SearchParams;
  onSearch: (next: SearchParams) => void;
}) {
  const t = useT(messages);
  const { q = "", ...filters } = query;
  const [text, setText] = useState(q);
  // A search from elsewhere (the frame's search) replaces the typed text; our own
  // (trimmed) search keeps it, with a space typed meanwhile.
  const [shown, setShown] = useState(q);
  if (q !== shown) {
    setShown(q);
    if (q !== text.trim()) setText(q);
  }
  const debounced = useDebounced(text.trim(), 300);
  const settled = debounced === text.trim();
  useEffect(() => {
    if (settled && debounced !== q) onSearch({ ...query, q: debounced || undefined });
  }, [settled, debounced, q, query, onSearch]);
  const invalid = filters.from && filters.to && filters.from > filters.to;
  const filtered = Object.values(filters).some(Boolean);
  const results = useSearch(invalid ? "" : q, filters);
  const count = results.isSuccess ? results.data.items.length : undefined;

  return (
    <Page className="max-w-5xl">
      <PageHeader title={t("title")} description={t("description")} />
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
            maxLength={500}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Filters filters={filters} onChange={(next) => onSearch({ ...next, q: query.q })} />
        {invalid ? (
          <p role="alert" className="text-destructive text-sm">
            {t("invalidRange")}
          </p>
        ) : null}
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm" role="status">
            {settled && q && count !== undefined
              ? t(count === RESULT_LIMIT ? "limited" : "count", { count })
              : null}
          </p>
          {filtered ? (
            <Button size="sm" variant="ghost" onClick={() => onSearch({ q: query.q })}>
              <X />
              {t("clear")}
            </Button>
          ) : null}
        </div>
      </div>
      {invalid ? null : !settled || results.isLoading ? (
        <LoadingState />
      ) : !q ? (
        <EmptyState icon={<FileSearch />} title={t("start")} description={t("startHint")} />
      ) : results.isError || !results.data ? (
        <ErrorState error={results.error} onRetry={() => void results.refetch()} />
      ) : results.data.items.length === 0 ? (
        <EmptyState icon={<FileSearch />} title={t("empty", { q })} description={t("emptyHint")} />
      ) : (
        <ul className="grid gap-3">
          {results.data.items.map((hit) => (
            <li key={hit.id}>
              <Result hit={hit} />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
