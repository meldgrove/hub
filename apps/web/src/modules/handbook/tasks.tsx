import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { GitPullRequestArrow } from "lucide-react";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@meldgrove/ui/states";
import { useQuietDay } from "@/app/quiet-mode";
import { TasksSection } from "@/components/tasks-section";
import { defineMessages, useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { changeSetListQuery, spacesQuery } from "./page/queries";

const messages = defineMessages({
  en: {
    title: "Handbook: change sets to review",
    all: "All change sets",
    none: "Nothing to review",
    noneHint: "Change sets that people or AI apps submit in your spaces show here.",
    by: "{space} · {name} · {time}",
    byVia: "{space} · {name} via {client} · {time}",
  },
  de: {
    title: "Handbuch: Änderungspakete zur Prüfung",
    all: "Alle Änderungspakete",
    none: "Nichts zu prüfen",
    noneHint: "Änderungspakete, die Personen oder KI-Apps in deinen Bereichen einreichen, erscheinen hier.",
    by: "{space} · {name} · {time}",
    byVia: "{space} · {name} über {client} · {time}",
  },
});

/**
 * The Handbook's section on My tasks: change sets waiting for review in the
 * spaces where the person is an owner or editor (the Hub sends no emails).
 * Hidden for people who review nothing.
 */
export function HandbookTasks() {
  const t = useT(messages);
  const format = useFormatter();
  const quietDay = useQuietDay();
  const spaces = useQuery(spacesQuery);
  const inReview = useQuery(changeSetListQuery({ status: "in_review" }));
  // Spaces from GitHub have no change sets.
  const reviewed = new Set(
    (spaces.data?.items ?? [])
      .filter((space) => space.myRole && !space.archived && space.source === "pages")
      .map((space) => space.slug),
  );
  if (spaces.isPending || (spaces.isSuccess && reviewed.size === 0)) return null;
  const waiting = (inReview.data?.items ?? []).filter((item) => reviewed.has(item.space.slug));
  const error = spaces.error ?? inReview.error;
  if (quietDay && !error) return null;
  return (
    <TasksSection
      title={t("title")}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/handbook/changes" search={{ status: "in_review" }}>
            {t("all")}
          </Link>
        </Button>
      }
    >
      {error ? (
        <ErrorState error={error} onRetry={() => void Promise.all([spaces.refetch(), inReview.refetch()])} />
      ) : inReview.isPending ? (
        <LoadingState />
      ) : waiting.length === 0 ? (
        <EmptyState icon={<GitPullRequestArrow />} title={t("none")} description={t("noneHint")} />
      ) : (
        <ul className="grid gap-2">
          {waiting.map((changeSet) => {
            const values = {
              space: changeSet.space.name,
              name: changeSet.author?.name ?? "",
              client: changeSet.clientName ?? "",
              time: format.relative(changeSet.updatedAt),
            };
            return (
              <li key={changeSet.id}>
                <Card className="py-3">
                  <CardContent className="grid min-w-0 gap-0.5 px-4">
                    <Link
                      to="/handbook/changes/$number"
                      params={{ number: String(changeSet.number) }}
                      className="truncate text-sm font-medium hover:underline"
                    >
                      #{changeSet.number} {changeSet.title}
                    </Link>
                    <span className="text-muted-foreground truncate text-sm">
                      {changeSet.clientName ? t("byVia", values) : t("by", values)}
                    </span>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </TasksSection>
  );
}
