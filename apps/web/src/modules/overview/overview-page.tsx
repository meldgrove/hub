import { LayoutDashboard } from "lucide-react";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState } from "@/ui/components/states";
import { useModules, type OverviewPart } from "@/app/modules";
import { useMe, useTimeZone } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { messages } from "./messages";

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

/** The start page: the day at a glance, from the cards of the active modules. */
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
  const top = at("top");
  const grid = at("grid");
  return (
    <Page>
      <PageHeader
        title={t(greetingFor(now, timeZone), { name: firstName })}
        description={format.day(now.toISOString())}
        actions={header.length > 0 ? render(header) : undefined}
      />
      {render(top)}
      {grid.length > 0 ? <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{render(grid)}</div> : null}
      {top.length + grid.length === 0 ? (
        <EmptyState icon={<LayoutDashboard />} title={t("empty")} description={t("emptyText")} />
      ) : null}
    </Page>
  );
}
