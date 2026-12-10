import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { formatEntryRef, type EntryHistory, type EventDetails } from "@hub/shared/api/logbook";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Page, PageHeader } from "@/ui/components/page";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useFormatter } from "@/lib/format";
import { useHistory } from "./api";
import { diffWords } from "./diff";
import { messages, type MessageKey } from "./messages";
import { Section } from "./parts";

type Revision = EntryHistory["revisions"][number];

const isKey = (key: string): key is MessageKey => key in messages.en;

/** What an event changed, in one line: who and in which role, from → to, the version. */
function useEventSummary() {
  const t = useT(messages);
  const format = useFormatter();
  const label = (key: string | null) => (key && isKey(key) ? t(key) : (key ?? t("none")));
  const date = (value: string | null) => (value ? format.date(value) : t("none"));
  return (action: string, d: EventDetails): string | null => {
    switch (action) {
      case "proposal.participant_added":
      case "proposal.participant_removed": {
        const role = d.role === "consent_giver" ? t("consentGiver") : t("feedbackGiver");
        const replaced = d.replacement ? ` · ${t("replacedBy", { ref: d.replacement })}` : "";
        return d.person ? `${d.person} (${role})${replaced}` : null;
      }
      case "proposal.decider_changed":
        return `${d.from ?? t("none")} → ${d.to ?? t("none")}`;
      case "proposal.type_changed":
        return `${label(d.from)} → ${label(d.to)}`;
      case "entry.impact_changed":
        return `${label(d.from && `impact_${d.from}`)} → ${label(d.to && `impact_${d.to}`)}`;
      case "proposal.deadline_extended":
        return `${d.phase === "objection" ? t("objectionDeadline") : t("feedbackDeadline")}: ${date(d.from)} → ${date(d.to)}`;
      case "proposal.objection_round_started":
        return d.to ? `${t("objectionDeadline")}: ${date(d.to)}` : null;
      default:
        return d.version !== null ? t("version", { number: d.version }) : null;
    }
  };
}

/** Old and new text in one, removed words struck through and added ones highlighted. */
export function DiffText(props: { before: string; after: string }) {
  return (
    <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
      {diffWords(props.before, props.after).map((part, index) =>
        part.kind === "same" ? (
          <span key={index}>{part.text}</span>
        ) : part.kind === "removed" ? (
          <del key={index} className="bg-red-500/15 text-red-800 line-through dark:text-red-300">
            {part.text}
          </del>
        ) : (
          <ins key={index} className="bg-emerald-500/15 text-emerald-800 no-underline dark:text-emerald-300">
            {part.text}
          </ins>
        ),
      )}
    </p>
  );
}

/** The fields of a revision as comparable texts. */
function fieldsOf(revision: Revision, t: (key: MessageKey) => string): [MessageKey, string][] {
  return [
    ["type", t(revision.type)],
    ["titleLabel", revision.title],
    ["summary", revision.summary],
    ["body", revision.body],
    ["rationale", revision.rationale],
    ["impact", revision.impact ? t(`impact_${revision.impact}`) : ""],
    ["team", revision.team ?? ""],
    ["affectedTeams", revision.affectedTeams.join(", ")],
    ["tags", revision.tags.join(", ")],
    ["linksLabel", revision.links.join("\n")],
    ["relatedLabel", revision.related.join(", ")],
  ];
}

function RevisionChanges(props: { before: Revision; after: Revision }) {
  const t = useT(messages);
  const before = new Map(fieldsOf(props.before, t));
  const changed = fieldsOf(props.after, t).filter(([key, value]) => before.get(key) !== value);
  return (
    <dl className="grid gap-3">
      {changed.map(([key, value]) => (
        <div key={key} className="grid gap-1">
          <dt className="text-muted-foreground text-xs font-medium">{t(key)}</dt>
          <dd>
            <DiffText before={before.get(key) ?? ""} after={value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function HistoryView({ entryRef, history }: { entryRef: string; history: EntryHistory }) {
  const t = useT(messages);
  const tc = useT(common);
  const format = useFormatter();
  const summarize = useEventSummary();
  const revisions = [...history.revisions].reverse();
  const versions = [...history.versions].reverse();
  const events = [...history.events].reverse();
  const previousRevision = new Map(
    history.revisions.map((revision, index) => [revision.revision, history.revisions[index - 1]]),
  );
  const previousVersion = new Map(
    history.versions.map((version, index) => [version.number, history.versions[index - 1]]),
  );
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={t("historyTitle", { ref: entryRef })}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/logbook/$ref" params={{ ref: entryRef }}>
              <ArrowLeft />
              {tc("back")}
            </Link>
          </Button>
        }
      />
      {revisions.length > 1 ? (
        <Section id="logbook-revisions" title={t("revisions")}>
          <ol className="grid gap-3">
            {revisions.map((revision) => {
              const before = previousRevision.get(revision.revision);
              return (
                <li key={revision.revision}>
                  <Card className="py-4">
                    <CardContent className="grid gap-3 px-4">
                      <p className="text-muted-foreground text-xs">
                        <span className="text-foreground font-medium">
                          {t("revision", { number: revision.revision })}
                        </span>{" "}
                        · {revision.editor} · {format.dateTime(revision.createdAt)}
                      </p>
                      {before ? (
                        <>
                          <p className="text-xs font-medium">
                            {t("compareWith", { number: before.revision })}
                          </p>
                          <RevisionChanges before={before} after={revision} />
                        </>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ol>
        </Section>
      ) : null}
      {versions.length > 1 ? (
        <Section id="logbook-versions" title={t("versions")}>
          <ol className="grid gap-3">
            {versions.map((version) => {
              const before = previousVersion.get(version.number);
              return (
                <li key={version.number}>
                  <Card className="py-4">
                    <CardContent className="grid gap-3 px-4">
                      <p className="text-muted-foreground text-xs">
                        <span className="text-foreground font-medium">
                          {t("version", { number: version.number })}
                        </span>{" "}
                        · {version.author} · {format.dateTime(version.createdAt)}
                      </p>
                      {version.changeNote ? <p className="text-sm">{version.changeNote}</p> : null}
                      {before ? (
                        <>
                          <p className="text-xs font-medium">
                            {t("compareVersion", { number: before.number })}
                          </p>
                          <DiffText before={before.text} after={version.text} />
                        </>
                      ) : (
                        <DiffText before={version.text} after={version.text} />
                      )}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ol>
        </Section>
      ) : null}
      <Section id="logbook-events" title={t("events")}>
        {events.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noEvents")}</p>
        ) : (
          <ol className="grid gap-1.5 text-sm">
            {events.map((event) => {
              const summary = summarize(event.action, event.details);
              return (
                <li key={event.id} className="flex flex-wrap items-baseline gap-x-2">
                  <time
                    dateTime={event.createdAt}
                    className="text-muted-foreground w-36 shrink-0 text-xs tabular-nums"
                  >
                    {format.dateTime(event.createdAt)}
                  </time>
                  <span className="font-medium">
                    {t(`event_${event.action.replace(".", "_")}` as MessageKey)}
                  </span>
                  {summary ? <span>{summary}</span> : null}
                  <span className="text-muted-foreground">{event.actor ?? t("system")}</span>
                  {event.details.reason ? (
                    <p className="text-muted-foreground w-full text-xs break-words whitespace-pre-wrap sm:pl-38">
                      {t("reason")}: {event.details.reason}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </Section>
    </Page>
  );
}

export function HistoryPage({ entryRef }: { entryRef: string }) {
  const query = useHistory(entryRef);
  const ref = /^\d+$/.test(entryRef) ? formatEntryRef(Number(entryRef)) : entryRef.toUpperCase();
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <HistoryView entryRef={ref} history={query.data} />;
}
