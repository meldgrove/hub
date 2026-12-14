import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, ClipboardList } from "lucide-react";
import type { AgendaItem } from "@hub/shared/api/agenda";
import type { MeetingPrep as Prep } from "@hub/shared/api/overview";
import { Button } from "@meldgrove/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@meldgrove/ui/collapsible";
import { Skeleton } from "@meldgrove/ui/skeleton";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useMeetingPrep } from "./day-api";
import { messages } from "./day-messages";

const isEmpty = (prep: Prep) =>
  prep.people.length + prep.guests.length + prep.decisions.length + prep.pages.length === 0;

/** "2 pages, 1 decision", or "who is coming" when there is nothing else. */
function useSummary() {
  const t = useT(messages);
  return (prep: Prep) => {
    const parts = [
      prep.decisions.length > 0 ? t("prepDecisions", { count: prep.decisions.length }) : null,
      prep.pages.length > 0 ? t("prepPages", { count: prep.pages.length }) : null,
    ].filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(", ") : t("prepWho");
  };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-1">
      <h4 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{title}</h4>
      {children}
    </section>
  );
}

function HubLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <Link to={url} className="break-words hover:underline">
      {children}
    </Link>
  );
}

function PrepDetails({ prep }: { prep: Prep }) {
  const t = useT(messages);
  if (isEmpty(prep)) return <p className="text-muted-foreground">{t("prepNothing")}</p>;
  const coming = [
    ...prep.people.map((person) =>
      person.teams.length > 0 ? `${person.name} (${person.teams.join(", ")})` : person.name,
    ),
    ...prep.guests.map((guest) => t("prepGuests", { count: guest.count, domain: guest.domain })),
  ];
  return (
    <div className="grid gap-3">
      {coming.length > 0 ? (
        <Section title={t("prepWhoTitle")}>
          <p>{coming.join(" · ")}</p>
        </Section>
      ) : null}
      {prep.decisions.length > 0 ? (
        <Section title={t("prepDecisionsTitle")}>
          <ul className="grid gap-1">
            {prep.decisions.map((decision) => (
              <li key={decision.url}>
                <HubLink url={decision.url}>
                  {decision.ref ? <span className="text-muted-foreground">{decision.ref}</span> : null}{" "}
                  {decision.title}
                </HubLink>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {prep.pages.length > 0 ? (
        <Section title={t("prepPagesTitle")}>
          <ul className="grid gap-1">
            {prep.pages.map((page) => (
              <li key={page.url}>
                <HubLink url={page.url}>{page.title}</HubLink>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <p className="text-muted-foreground text-xs">{t("prepPrivate")}</p>
    </div>
  );
}

/**
 * "Prepared for you": who is coming, decisions and Handbook pages that belong to the meeting. One
 * line that opens; with `eager` it is read at once, so the line can say
 * what is there (today's meetings), else when it opens (Coming up).
 */
export function MeetingPrep({
  id,
  open: next = false,
  eager = false,
}: {
  id: string;
  open?: boolean;
  eager?: boolean;
}) {
  const t = useT(messages);
  const tc = useT(common);
  const summary = useSummary();
  const [override, setOpen] = useState<boolean>();
  const open = override ?? next;
  const query = useMeetingPrep(id, eager || open);
  // Read at once and nothing there: no line at all.
  if (eager && query.data && isEmpty(query.data)) return null;
  const what = query.data ? summary(query.data) : null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-1 text-sm">
      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group flex items-start gap-1.5 text-left">
        <ClipboardList className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>{what ? t("prepLine", { what }) : t("prepared")}</span>
        <ChevronRight
          className="mt-0.5 size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="bg-muted/40 mt-2 rounded-md border p-3">
        {query.isPending ? (
          <div className="grid gap-2" aria-hidden>
            <Skeleton className="h-4" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : query.isError || !query.data ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{t("prepFailed")}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
              {tc("retry")}
            </Button>
          </div>
        ) : (
          <PrepDetails prep={query.data} />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Below a meeting in "Coming up": its prep, read when it opens. */
export function MeetingDetails({ item }: { item: AgendaItem }) {
  return <MeetingPrep id={item.id} />;
}
