import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileSearch, Search, Sparkles } from "lucide-react";
import { isExternalPath, type SearchHit } from "@hub/shared/api/search";
import { useAllModules } from "@/app/modules";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { Badge } from "@/ui/components/badge";
import { Card, CardContent } from "@/ui/components/card";
import { Input } from "@/ui/components/input";
import { useDebounced } from "@/hooks/use-debounced";
import { useLocale, useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useSearch } from "./api";
import { Highlighted } from "./highlight";
import { messages } from "./messages";

function Result({ hit }: { hit: SearchHit }) {
  const locale = useLocale();
  const format = useFormatter();
  // Every module: results never come from one that is off.
  const modules = useAllModules();
  const module = modules.find((candidate) => candidate.id === hit.source);
  const source = module?.name?.[locale] ?? hit.source;
  return (
    <Card className="py-4">
      <CardContent className="grid gap-1.5 px-4">
        <div className="flex flex-wrap items-center gap-2">
          {hit.ref ? <span className="text-muted-foreground font-mono text-xs">{hit.ref}</span> : null}
          {isExternalPath(hit.path) ? (
            // A document from outside the Hub opens its original.
            <a
              href={hit.path}
              target="_blank"
              rel="noreferrer"
              className="font-medium underline-offset-4 hover:underline"
            >
              {hit.title}
            </a>
          ) : (
            <Link to={hit.path} className="font-medium underline-offset-4 hover:underline">
              {hit.title}
            </Link>
          )}
          <Badge variant="secondary">{source}</Badge>
          {hit.date ? (
            <time
              dateTime={hit.date}
              title={format.dateTime(hit.date)}
              className="text-muted-foreground ml-auto text-xs"
            >
              {format.relative(hit.date)}
            </time>
          ) : null}
        </div>
        {hit.snippet ? (
          <p className="text-muted-foreground text-sm">
            <Highlighted text={hit.snippet} />
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Search across the Hub: the "Show all results" of the frame's search. */
export function SearchPage(props: { q: string; onSearch: (q: string | undefined) => void }) {
  const t = useT(messages);
  const { onSearch } = props;
  const [text, setText] = useState(props.q);
  // A search from elsewhere (the frame's search) replaces the typed text.
  const [shown, setShown] = useState(props.q);
  if (props.q !== shown) {
    setShown(props.q);
    setText(props.q);
  }
  const q = useDebounced(text.trim(), 300);
  const settled = q === text.trim();
  useEffect(() => {
    if (settled && q !== props.q) onSearch(q || undefined);
  }, [settled, q, props.q, onSearch]);
  const results = useSearch(q);

  return (
    <Page>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:w-96">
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
        {q && results.data ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm sm:ml-auto" role="status">
            {results.data.semantic ? (
              <span className="flex items-center gap-1">
                <Sparkles className="size-3.5" aria-hidden />
                {t("semantic")}
              </span>
            ) : null}
            {t("count", { count: results.data.items.length })}
          </p>
        ) : null}
      </div>
      {!q ? (
        <EmptyState icon={<FileSearch />} title={t("start")} description={t("startHint")} />
      ) : results.isLoading ? (
        <LoadingState />
      ) : results.isError || !results.data ? (
        <ErrorState error={results.error} onRetry={() => void results.refetch()} />
      ) : results.data.items.length === 0 ? (
        <EmptyState
          icon={<FileSearch />}
          title={t("empty", { q })}
          description={t("emptyHint")}
          action={
            <Link to="/people" search={{ q }} className="text-sm underline underline-offset-4">
              {t("people", { q })}
            </Link>
          }
        />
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
