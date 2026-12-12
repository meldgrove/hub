import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Search } from "lucide-react";
import type { CrmResults } from "@hub/shared/api/crm";
import { useT } from "@/i18n";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Input } from "@/ui/components/input";
import { Label } from "@/ui/components/label";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { LoadingState, ErrorState } from "@/ui/components/states";
import { connectionsQuery } from "./api";
import { crmMessages } from "./crm-messages";

type Failure = "unavailable" | "expired" | "denied";
function retryAfter(body: unknown) {
  const seconds =
    typeof body === "object" && body !== null && "retryAfter" in body ? Number(body.retryAfter) : 0;
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 60;
}

/** Never put the search or results into a URL, query key, browser storage or mutation history. */
function Lookup({ binding }: { binding: string }) {
  const t = useT(crmMessages);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [answer, setAnswer] = useState<CrmResults>();
  const [wait, setWait] = useState(0);
  const current = useRef<AbortController | null>(null);
  function clear() {
    current.current?.abort();
    setBusy(false);
    setFailure(undefined);
    setAnswer(undefined);
  }

  useEffect(() => {
    const hide = () => {
      if (document.hidden) {
        clear();
        setQuery("");
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      current.current?.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function submit() {
    if (!query.trim() || wait || busy) return;
    clear();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    try {
      const result = await api.post<CrmResults>(
        "/connections/crm/search",
        { query: query.trim(), binding },
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) setAnswer(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 429) setWait(retryAfter(error.body));
      else if (error instanceof ApiError && error.status === 403) setFailure("denied");
      else if (error instanceof ApiError && error.code === "crm_reconnect") setFailure("expired");
      else setFailure("unavailable");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="space-y-2"
          autoComplete="off"
        >
          <Label htmlFor="crm-name">{t("name")}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              className="min-w-40 flex-1"
              id="crm-name"
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={query}
              maxLength={100}
              onChange={(event) => {
                clear();
                setQuery(event.target.value);
              }}
            />
            <Button disabled={busy || wait > 0 || !query.trim()} type="submit">
              {busy ? <Spinner /> : <Search aria-hidden />}
              {t("search")}
            </Button>
          </div>
        </form>
        <div aria-live="polite">
          {wait ? <p>{t("limited", { seconds: wait })}</p> : null}
          {failure ? (
            <p className="text-destructive" role="alert">
              {t(failure)}
            </p>
          ) : null}
          {answer ? (
            answer.contacts.length ? (
              <ul className="divide-y">
                {answer.contacts.map(({ name, url }) => (
                  <li key={url}>
                    <a
                      href={url}
                      className="flex items-center justify-between gap-4 py-3 hover:underline"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span className="min-w-0 break-words">{name}</span>
                      <span className="sr-only">{t("opens")}</span>
                      <ArrowUpRight aria-hidden className="size-4 shrink-0" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("empty")}</p>
            )
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function CrmSearchPage() {
  const t = useT(crmMessages);
  const connections = useQuery({
    ...connectionsQuery,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 30_000,
  });
  if (connections.isPending) return <LoadingState />;
  if (connections.isError)
    return <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />;
  const crm = connections.data.crm;
  const description =
    crm?.connected && crm.account && crm.origin
      ? t("who", { account: crm.account, origin: crm.origin })
      : !crm?.origin
        ? t("disabled")
        : crm.account
          ? t("expired")
          : t("connectFirst");
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={description} />
      {crm?.binding ? <Lookup key={crm.binding} binding={crm.binding} /> : null}
      <Link
        className="text-muted-foreground self-start text-sm hover:underline"
        to="/settings"
        hash="connections"
      >
        {t("settings")}
      </Link>
    </Page>
  );
}
