import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  CalendarDays,
  CheckSquare,
  Circle,
  ExternalLink,
  Landmark,
  Mail,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import type { Brief, BriefPoint } from "@hub/shared/api/brief";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { Skeleton } from "@/ui/components/skeleton";
import { Spinner } from "@/ui/components/spinner";
import { EmptyState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useBrief, useWriteBrief } from "./api";
import { messages } from "./messages";

/** The server writes a brief again after ten minutes. */
const REWRITE_AFTER_MS = 10 * 60_000;

const ICONS = { meeting: CalendarDays, email: Mail, task: CheckSquare, decision: Landmark };

/** A path in the Hub (a decision), not another site. */
const isOwnPage = (url: string) => url.startsWith("/") && !url.startsWith("//");

function Point({ point }: { point: BriefPoint }) {
  const t = useT(messages);
  const Icon = point.kind ? ICONS[point.kind] : Circle;
  return (
    <li className="flex gap-3">
      <Icon
        className={
          point.kind
            ? "text-muted-foreground mt-0.5 size-4 shrink-0"
            : "text-muted-foreground mt-2 size-1.5 shrink-0 fill-current"
        }
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        {point.text}
        {point.url && isOwnPage(point.url) ? (
          <>
            {" "}
            {/* The Hub's own page (a decision): opens here. */}
            <Link
              to={point.url}
              className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
            >
              {t("open")}
            </Link>
          </>
        ) : point.url ? (
          <>
            {" "}
            <a
              href={point.url}
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
            >
              {t("open")}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          </>
        ) : null}
      </span>
    </li>
  );
}

function ReadyBrief({ brief }: { brief: Brief }) {
  const t = useT(messages);
  if (!brief.summary && brief.points.length === 0) {
    return <EmptyState title={t("nothing")} description={t("nothingText")} icon={<Sparkles />} />;
  }
  return (
    <div className="grid gap-4">
      {brief.summary ? <p className="text-base">{brief.summary}</p> : null}
      {brief.points.length > 0 ? (
        <ul className="grid gap-3">
          {brief.points.map((point, index) => (
            <Point key={index} point={point} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** True from `at` (ms) on; re-renders when that moment comes. */
function useReached(at: number | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (at === null || at <= Date.now()) return;
    const timer = setTimeout(() => setTick((tick) => tick + 1), at - Date.now());
    return () => clearTimeout(timer);
  }, [at]);
  return at !== null && at <= Date.now();
}

/** The morning brief at the top of the overview. Hidden without an AI model or when turned off. */
export function BriefCard() {
  const t = useT(messages);
  const format = useFormatter();
  const query = useBrief();
  const write = useWriteBrief();
  const state = query.data;
  const written = state?.state === "ready" && state.brief ? Date.parse(state.brief.createdAt) : null;
  const canRewrite = useReached(written === null ? null : written + REWRITE_AFTER_MS);
  if (query.isError || !state || state.state === "unavailable" || state.state === "off") {
    if (query.isPending) return <Skeleton className="h-32" aria-hidden />;
    return null;
  }

  const start = () => write.mutate(undefined, { onError: (error) => toast.error(errorMessage(error)) });
  const busy = write.isPending || state.state === "writing";
  const brief = state.state === "ready" ? state.brief : null;

  let body;
  switch (state.state) {
    case "scheduled":
      body = (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted-foreground">
            {!state.scheduledAt
              ? t("notToday")
              : Date.parse(state.scheduledAt) > Date.now()
                ? t("scheduled", { time: format.time(state.scheduledAt) })
                : t("soon")}
          </p>
          <Button type="button" variant="outline" onClick={start} disabled={busy}>
            {t("writeNow")}
          </Button>
        </div>
      );
      break;
    case "writing":
      body = (
        <p className="text-muted-foreground flex items-center gap-2" role="status">
          <Spinner />
          {t("writing")}
        </p>
      );
      break;
    case "failed":
      body = (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>
            <p className="text-foreground font-medium">{t("failed")}</p>
            <p>{t("failedText")}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={start}
              disabled={busy}
            >
              {t("tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      );
      break;
    case "ready":
      body = <ReadyBrief brief={state.brief!} />;
      break;
  }

  return (
    <Card role="region" aria-labelledby="overview-brief">
      <CardHeader>
        <CardTitle>
          <h2 id="overview-brief" className="flex items-center gap-2">
            <Sparkles className="text-muted-foreground size-4" aria-hidden />
            {t("title")}
          </h2>
        </CardTitle>
        <CardDescription>
          {brief ? t("hintReady", { time: format.relative(brief.createdAt) }) : t("hintOther")}
        </CardDescription>
        <CardAction className="flex items-center gap-1">
          {brief && canRewrite ? (
            <Button type="button" variant="ghost" size="sm" onClick={start} disabled={busy}>
              {t("writeAgain")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" asChild>
            <Link to="/settings" hash="brief">
              {t("manage")}
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        {body}
        {brief?.unread.map((source) => (
          <Alert key={source}>
            <TriangleAlert />
            <AlertDescription>{t(source === "google" ? "unreadGoogle" : "unreadNotion")}</AlertDescription>
          </Alert>
        ))}
      </CardContent>
    </Card>
  );
}
