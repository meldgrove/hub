import type { ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { CalmDayContext, useCalmMode, useCalmSession } from "@/app/calm-mode";
import { useCalmDetails } from "@/components/calm-details";
import { Lake } from "@/components/lake";
import { useTimeZone } from "@/hooks/use-me";
import { useNowAt } from "@/hooks/use-now-at";
import { useT } from "@/i18n";
import { dayInZone } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { NextMeeting } from "@/modules/connections";
import { MINUTE, useCalmCalendar } from "./calm-calendar";
import { calmMessages } from "./calm-messages";

/** Sessions can span midnight. Time zones include half-hour and quarter-hour offsets. */
export function useDayClock() {
  const active = useCalmMode();
  const quarter = 15 * MINUTE;
  const next = (Math.floor(Date.now() / quarter) + 1) * quarter;
  return new Date(useNowAt(active ? [next] : []));
}

function Upcoming() {
  const t = useT(calmMessages);
  const { next, calendarNotice } = useCalmCalendar(true);
  if (!next) return calendarNotice;
  return (
    <section className="grid gap-4 border-t pt-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <CalendarDays className="text-muted-foreground size-4" />
        {t("next")}
      </h2>
      <NextMeeting key={next.id} meeting={next} />
    </section>
  );
}

/** Keep due work and the next meeting in view. Revealing the rest is local to this page. */
export function CalmPage({
  page,
  now,
  title,
  description,
  actions,
  children,
}: {
  page: "overview" | "tasks";
  now: Date;
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useT(calmMessages);
  const timeZone = useTimeZone();
  const { resolved } = useTheme();
  const [session] = useCalmSession();
  const { calm, toggle } = useCalmDetails(true);
  const day = calm ? dayInZone(timeZone, now) : null;
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={title}
        description={calm && page === "tasks" ? t("tasks") : description}
        actions={
          calm ? (
            <Lake night={resolved === "dark"} className="hidden w-40 text-foreground/75 sm:block" />
          ) : (
            actions
          )
        }
      />
      {session && (calm || page === "tasks") && <Upcoming />}
      <CalmDayContext.Provider value={day}>{children}</CalmDayContext.Provider>
      {toggle}
    </Page>
  );
}
