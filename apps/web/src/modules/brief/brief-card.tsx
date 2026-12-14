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
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Button } from "@meldgrove/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Skeleton } from "@meldgrove/ui/skeleton";
import { Spinner } from "@meldgrove/ui/spinner";
import { EmptyState } from "@meldgrove/ui/states";
import { useQuietDay } from "@/app/quiet-mode";
import { useClearMonday } from "@/app/modules";
import { useNowAt } from "@/hooks/use-now-at";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { DismissEmailButton } from "@/modules/connections";
import { useBrief, useWriteBrief } from "./api";
import { useCurrentBrief, type CurrentBrief, type CurrentPoint } from "./current";
import { messages } from "./messages";

/** The server writes a brief again after ten minutes. */
const REWRITE_AFTER_MS = 10 * 60_000;

const ICONS = { meeting: CalendarDays, email: Mail, task: CheckSquare, decision: Landmark };

/** A path in the Hub (a decision), not another site. */
const isOwnPage = (url: string) => url.startsWith("/") && !url.startsWith("//");

function Point({ point }: { point: CurrentPoint }) {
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
      {point.email && <DismissEmailButton item={point.email} />}
    </li>
  );
}

function ReadyBrief({ brief }: { brief: CurrentBrief }) {
  const t = useT(messages);
  if (brief.cleared) return null;
  if (!brief.summary && brief.points.length === 0) {
    if (brief.unread.length) return <p>{t("incomplete")}</p>;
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

/** The morning brief at the top of the overview. Hidden without an AI model or when turned off. */
export function BriefCard() {
  const t = useT(messages);
  const format = useFormatter();
  const query = useBrief();
  const write = useWriteBrief();
  const state = query.data;
  const brief = useCurrentBrief(state?.brief);
  const rewriteAt =
    state?.state === "ready" && brief ? Date.parse(brief.createdAt) + REWRITE_AFTER_MS : Infinity;
  const quietDay = useQuietDay();
  const clearMonday = useClearMonday();
  const canRewrite = useNowAt([rewriteAt]) >= rewriteAt;
  if (query.isError || !state || state.state === "unavailable" || state.state === "off") {
    if (!quietDay && query.isPending) return <Skeleton className="h-32" aria-hidden />;
    return null;
  }

  const start = () => write.mutate(undefined, { onError: (error) => toast.error(errorMessage(error)) });
  const busy = write.isPending || state.state === "writing";
  const unread = brief?.unread.length ? (
    <Alert>
      <TriangleAlert />
      <AlertDescription>
        {t("unread", { sources: brief.unread.map((source) => t(source)).join(", ") })}
      </AlertDescription>
    </Alert>
  ) : null;
  if (quietDay && state.state !== "failed") return unread;
  if (state.state === "ready" && brief?.cleared) {
    return (
      <>
        {unread}
        {canRewrite && (
          <Button type="button" className="w-fit" variant="ghost" size="sm" onClick={start} disabled={busy}>
            <Sparkles aria-hidden />
            {t("updateBrief")}
          </Button>
        )}
      </>
    );
  }
  if (clearMonday && state.state === "ready" && !brief?.summary && !brief?.points.length && !unread)
    return null;

  let body;
  switch (state.state) {
    case "no_sources":
      body = (
        <>
          {brief && <ReadyBrief brief={brief} />}
          <p>{t("noSources")}</p>
        </>
      );
      break;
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
      body = <ReadyBrief brief={brief!} />;
      break;
  }

  return (
    <Card role="region" aria-labelledby="overview-brief">
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 basis-60 gap-2">
          <CardTitle>
            <h2 id="overview-brief" className="flex items-center gap-2">
              <Sparkles className="text-muted-foreground size-4" aria-hidden />
              {t("title")}
            </h2>
          </CardTitle>
          <CardDescription>
            {brief
              ? t(brief.summary || brief.points.length ? "hintReady" : "hintEmpty", {
                  time: format.relative(brief.createdAt),
                })
              : t("hintOther")}
          </CardDescription>
        </div>
        <CardAction className="flex flex-wrap items-center gap-1">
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
        {unread}
      </CardContent>
    </Card>
  );
}
