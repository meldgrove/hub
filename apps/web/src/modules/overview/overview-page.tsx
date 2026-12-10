import type { ReactNode } from "react";
import { CalendarDays, CheckSquare, Landmark, Mail } from "lucide-react";
import { Page, PageHeader } from "@/ui/components/page";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { EmptyState } from "@/ui/components/states";
import { useMe, useTimeZone } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { BriefCard } from "@/modules/brief/brief-card";
import { messages } from "./messages";
import { Emails, ManageAccountsLink, Meetings, Tasks } from "./sources";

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

function Section(props: { id: string; title: string; hint: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Card role="region" aria-labelledby={props.id}>
      <CardHeader>
        <CardTitle>
          <h2 id={props.id} className="flex items-center gap-2">
            <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>
              {props.icon}
            </span>
            {props.title}
          </h2>
        </CardTitle>
        <CardDescription>{props.hint}</CardDescription>
      </CardHeader>
      <CardContent>{props.children}</CardContent>
    </Card>
  );
}

function Soon() {
  const t = useT(messages);
  return <EmptyState title={t("soon")} description={t("soonText")} />;
}

/** The start page: the day at a glance. */
export function OverviewPage() {
  const t = useT(messages);
  const me = useMe();
  const format = useFormatter();
  const timeZone = useTimeZone();
  const now = new Date();
  const firstName = (me.name || me.email).split(/\s+/)[0] ?? "";
  return (
    <Page>
      <PageHeader
        title={t(greetingFor(now, timeZone), { name: firstName })}
        description={format.day(now.toISOString())}
        actions={<ManageAccountsLink />}
      />
      <BriefCard />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section
          id="overview-meetings"
          title={t("meetings")}
          hint={t("meetingsHint")}
          icon={<CalendarDays />}
        >
          <Meetings />
        </Section>
        <Section id="overview-emails" title={t("emails")} hint={t("emailsHint")} icon={<Mail />}>
          <Emails />
        </Section>
        <Section id="overview-tasks" title={t("tasks")} hint={t("tasksHint")} icon={<CheckSquare />}>
          <Tasks timeZone={timeZone} />
        </Section>
        <Section id="overview-decisions" title={t("decisions")} hint={t("decisionsHint")} icon={<Landmark />}>
          <Soon />
        </Section>
      </div>
    </Page>
  );
}
