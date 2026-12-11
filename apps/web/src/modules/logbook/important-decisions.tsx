import { Link } from "@tanstack/react-router";
import { Landmark } from "lucide-react";
import { Button } from "@/ui/components/button";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { OverviewCard } from "@/components/overview-card";
import { useImportantDecisions } from "./api";
import { messages } from "./messages";
import { EntryLink } from "./parts";

/** The overview's "Important decisions": large decisions of the last 14 days. */
export function ImportantDecisions() {
  const t = useT(messages);
  const format = useFormatter();
  const query = useImportantDecisions();
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data.items.length === 0)
    return (
      <EmptyState
        icon={<Landmark />}
        title={t("importantEmpty")}
        description={t("importantEmptyHint")}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/logbook">{t("openLogbook")}</Link>
          </Button>
        }
      />
    );
  return (
    <ul className="grid gap-3">
      {query.data.items.map((item) => (
        <li key={item.id} className="grid gap-0.5">
          <EntryLink number={item.number} title={item.title} />
          <p className="text-muted-foreground line-clamp-2 text-sm">{item.summary}</p>
          <p className="text-muted-foreground text-xs">
            {[item.team, format.date(item.at)].filter(Boolean).join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The overview card around `ImportantDecisions`. */
export function ImportantDecisionsCard() {
  const t = useT(messages);
  return (
    <OverviewCard
      id="overview-decisions"
      title={t("importantTitle")}
      hint={t("importantHint")}
      icon={<Landmark />}
    >
      <ImportantDecisions />
    </OverviewCard>
  );
}
