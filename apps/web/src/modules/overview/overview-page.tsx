import { LayoutDashboard } from "lucide-react";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState } from "@/ui/components/states";
import { useModules, type OverviewPart } from "@/app/modules";
import { useMe, useTimeZone } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useAgendaParts } from "./agenda-api";
import { ComingUpCard } from "./coming-up";
import { messages } from "./messages";
import { NeedsYouCard } from "./needs-you";

type Key = "greetingMorning" | "greetingDay" | "greetingEvening";

/** The greeting for the hour in the person's time zone. */
export function greetingFor(now: Date, timeZone?: string): Key {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now),
  );
  if (hour >= 4 && hour < 11) return "greetingMorning";
  if (hour >= 18 || hour < 4) return "greetingEvening";
  return "greetingDay";
}

const render = (parts: OverviewPart[]) => parts.map(({ id, Component }) => <Component key={id} />);

/**
 * The start page, ordered by time: under Today the brief, the meetings and
 * "Needs you today", then what is coming up in the next 7 days, from the
 * active modules' cards and agenda parts.
 */
export function OverviewPage() {
  const t = useT(messages);
  const me = useMe();
  const format = useFormatter();
  const timeZone = useTimeZone();
  const now = new Date();
  const firstName = (me.name || me.email).split(/\s+/)[0] ?? "";
  const parts = useModules().flatMap((module) => module.overview ?? []);
  const at = (place: OverviewPart["place"]) => parts.filter((part) => part.place === place);
  const header = at("header");
  const today = [...at("top"), ...at("today")];
  const agenda = useAgendaParts();
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={t(greetingFor(now, timeZone), { name: firstName })}
        description={format.day(now.toISOString())}
        actions={header.length > 0 ? render(header) : undefined}
      />
      {today.length + agenda.length > 0 ? (
        <section aria-labelledby="overview-today" className="grid gap-4">
          <h2 id="overview-today" className="text-lg font-semibold">
            {t("today")}
          </h2>
          {render(today)}
          <NeedsYouCard />
        </section>
      ) : (
        <EmptyState icon={<LayoutDashboard />} title={t("empty")} description={t("emptyText")} />
      )}
      {agenda.length > 0 ? (
        <section aria-labelledby="overview-coming-up" className="grid gap-4">
          <div>
            <h2 id="overview-coming-up" className="text-lg font-semibold">
              {t("comingUp")}
            </h2>
            <p className="text-muted-foreground text-sm">{t("comingUpHint")}</p>
          </div>
          <ComingUpCard />
        </section>
      ) : null}
    </Page>
  );
}
