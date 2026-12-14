import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRightLeft, History, Pencil, Plus } from "lucide-react";
import { formatEntryRef, IMPACTS, type Impact } from "@hub/shared/api/logbook";
import type { EntryDetail } from "@hub/shared/api/proposals";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Field, FieldDescription, FieldLabel } from "@meldgrove/ui/field";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { ErrorState, LoadingState } from "@meldgrove/ui/states";
import { useCalmDetails } from "@/components/calm-details";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useAct, useEntry } from "./api";
import { FormDialog, TextField } from "./form-dialog";
import { messages } from "./messages";
import {
  EntryLink,
  Fact,
  ImpactBadge,
  PersonalDataCheckbox,
  PlainText,
  Section,
  StatusBadge,
  TypeBadge,
} from "./parts";
import { ProposalPanel } from "./proposal-panel";

function AddAddendum({ entry }: { entry: EntryDetail }) {
  const t = useT(messages);
  const act = useAct();
  const [text, setText] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  return (
    <FormDialog
      trigger={
        <Button size="sm" variant="outline">
          <Plus />
          {t("addAddendum")}
        </Button>
      }
      title={t("addAddendum")}
      description={t("addendumHint")}
      submitLabel={t("addAddendum")}
      done={t("addendumAdded")}
      onOpen={() => {
        setText("");
        setConfirmed(false);
      }}
      onSubmit={() => act("post", `/entries/${entry.id}/addenda`, { text, personalDataConfirmed: confirmed })}
    >
      {(problems) => (
        <>
          <TextField
            label={t("addenda")}
            value={text}
            onChange={setText}
            required
            error={problems.fields.text}
          />
          <PersonalDataCheckbox
            checked={confirmed}
            onChange={setConfirmed}
            error={problems.fields.personalDataConfirmed}
          />
        </>
      )}
    </FormDialog>
  );
}

function ChangeImpact({ entry }: { entry: EntryDetail }) {
  const t = useT(messages);
  const act = useAct();
  const [impact, setImpact] = useState<Impact>(entry.impact ?? "medium");
  return (
    <FormDialog
      trigger={
        <Button size="sm" variant="outline">
          <ArrowRightLeft />
          {t("changeImpact")}
        </Button>
      }
      title={t("changeImpact")}
      submitLabel={t("changeImpact")}
      done={t("impactChanged")}
      onOpen={() => setImpact(entry.impact ?? "medium")}
      onSubmit={() => act("put", `/entries/${entry.id}/impact`, { impact })}
    >
      {() => (
        <Field>
          <FieldLabel htmlFor="logbook-impact">{t("impact")}</FieldLabel>
          <NativeSelect
            id="logbook-impact"
            wrapperClassName="w-full"
            value={impact}
            onChange={(event) => setImpact(event.target.value as Impact)}
          >
            {IMPACTS.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {t(`impact_${value}`)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>{t(`impactHint_${impact}`)}</FieldDescription>
        </Field>
      )}
    </FormDialog>
  );
}

function Facts({ entry }: { entry: EntryDetail }) {
  const t = useT(messages);
  const format = useFormatter();
  const { decision, outcome } = entry;
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <Fact label={t("team")}>{entry.team?.name ?? t("noTeam")}</Fact>
          {entry.affectedTeams.length > 0 ? (
            <Fact label={t("affects")}>{entry.affectedTeams.map((team) => team.name).join(", ")}</Fact>
          ) : null}
          <Fact label={t("author")}>{entry.author.name}</Fact>
          {decision ? (
            <>
              <Fact label={t("decider")}>{decision.decider.name}</Fact>
              <Fact label={t("how")}>{t(`how_${decision.howDecided}`)}</Fact>
              {decision.reversibility ? (
                <Fact label={t("reversibility")}>
                  {t(decision.reversibility)}
                  {decision.reversibilityReason ? (
                    <span className="text-muted-foreground block text-xs">
                      {decision.reversibilityReason}
                    </span>
                  ) : null}
                </Fact>
              ) : null}
              {outcome && (outcome.result === "adopted" || outcome.result === "recorded") ? (
                <Fact label={t("decidedOnLabel")}>{format.date(outcome.decidedOn)}</Fact>
              ) : null}
              {decision.effectiveDate ? (
                <Fact label={t("effectiveDate")}>{format.date(decision.effectiveDate)}</Fact>
              ) : null}
              {decision.reviewDate ? (
                <Fact label={t("reviewDate")}>{format.date(decision.reviewDate)}</Fact>
              ) : null}
            </>
          ) : null}
          {entry.involved.length > 0 ? (
            <Fact label={t("involved")}>{entry.involved.map((person) => person.name).join(", ")}</Fact>
          ) : null}
          {entry.publishedAt ? (
            <Fact label={t("published")}>{format.dateTime(entry.publishedAt)}</Fact>
          ) : null}
          {entry.editedAt ? <Fact label={t("edited")}>{format.dateTime(entry.editedAt)}</Fact> : null}
          {entry.tags.length > 0 ? (
            <Fact label={t("tags")}>
              <span className="flex flex-wrap gap-1">
                {entry.tags.map((tag) => (
                  <Badge key={tag.id} variant="secondary">
                    {tag.name}
                  </Badge>
                ))}
              </span>
            </Fact>
          ) : null}
          {entry.supersedes ? (
            <Fact label={t("replaces")}>
              <EntryLink number={entry.supersedes.number} title={entry.supersedes.title} />
            </Fact>
          ) : null}
          {entry.related.length > 0 ? (
            <Fact label={t("related")}>
              <ul className="grid gap-1">
                {entry.related.map((related) => (
                  <li key={related.id}>
                    <EntryLink number={related.number} title={related.title} />
                  </li>
                ))}
              </ul>
            </Fact>
          ) : null}
          {entry.links.length > 0 ? (
            <Fact label={t("links")}>
              <ul className="grid gap-1">
                {entry.links.map((link) => (
                  <li key={link}>
                    <a
                      href={link}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-primary break-all underline underline-offset-4"
                    >
                      {link}
                    </a>
                  </li>
                ))}
              </ul>
            </Fact>
          ) : null}
        </dl>
      </CardContent>
    </Card>
  );
}

function Outcome({ entry }: { entry: EntryDetail }) {
  const t = useT(messages);
  const { outcome } = entry;
  if (!outcome) return null;
  if (outcome.result === "rejected" || outcome.result === "withdrawn") {
    if (!outcome.finalText) return null;
    return (
      <Section
        id="logbook-outcome"
        title={outcome.result === "rejected" ? t("rejectionRationale") : t("withdrawalReason")}
      >
        <PlainText text={outcome.finalText} />
      </Section>
    );
  }
  return (
    <>
      <Section id="logbook-decision" title={t("decisionText")}>
        <Card className="border-primary/40 py-4">
          <CardContent className="px-4">
            <PlainText text={outcome.finalText} />
          </CardContent>
        </Card>
      </Section>
      {outcome.objectionHandling ? (
        <Section id="logbook-objection-handling" title={t("objectionHandling")}>
          <PlainText text={outcome.objectionHandling} />
        </Section>
      ) : null}
    </>
  );
}

function EntryView({ entry }: { entry: EntryDetail }) {
  const t = useT(messages);
  const format = useFormatter();
  const { calm, toggle } = useCalmDetails();
  const ref = formatEntryRef(entry.number);
  const isDecision = entry.type === "decision";
  const isNote = !isDecision && !entry.isProposal;
  return (
    <Page className={calm ? "max-w-4xl" : undefined}>
      <PageHeader
        title={
          <span className="block whitespace-normal">
            <span className="text-muted-foreground mr-2 font-mono text-base font-normal">{ref}</span>
            {entry.title}
          </span>
        }
        description={
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <TypeBadge type={entry.type} isProposal={entry.isProposal} />
            <StatusBadge status={entry.status} superseded={Boolean(entry.supersededBy)} />
            <ImpactBadge impact={entry.impact} pinned={entry.pinned} />
            {entry.decision?.reversibility ? (
              <Badge variant="outline">{t(entry.decision.reversibility)}</Badge>
            ) : null}
          </span>
        }
        actions={
          <>
            {entry.may.edit && isNote ? (
              <Button asChild variant="outline" size="sm">
                <Link to="/logbook/$ref/edit" params={{ ref }}>
                  <Pencil />
                  {t("edit")}
                </Link>
              </Button>
            ) : null}
            {entry.may.changeImpact ? <ChangeImpact entry={entry} /> : null}
            {entry.status !== "draft" ? (
              <Button asChild variant="ghost" size="sm">
                <Link to="/logbook/$ref/history" params={{ ref }}>
                  <History />
                  {t("history")}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      {entry.supersededBy ? (
        <Alert>
          <ArrowRightLeft />
          <AlertDescription>
            <span>
              {t("replacedByHint")}{" "}
              <EntryLink number={entry.supersededBy.number} title={entry.supersededBy.title} />
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className={calm ? "grid gap-6" : "grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"}>
        <div className="grid min-w-0 content-start gap-6">
          <p className="text-base leading-relaxed">{entry.summary}</p>
          <Outcome entry={entry} />
          {entry.body ? (
            <Section id="logbook-body" title={isNote ? t("details") : t("context")}>
              <PlainText text={entry.body} />
            </Section>
          ) : null}
          {entry.rationale ? (
            <Section id="logbook-rationale" title={t("rationale")}>
              <PlainText text={entry.rationale} />
            </Section>
          ) : null}
          {entry.proposal ? <ProposalPanel entry={entry} proposal={entry.proposal} /> : null}
          {entry.addenda.length > 0 || entry.may.addAddendum ? (
            <Section
              id="logbook-addenda"
              title={t("addenda")}
              actions={entry.may.addAddendum ? <AddAddendum entry={entry} /> : null}
            >
              {entry.addenda.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("addendumHint")}</p>
              ) : (
                <ul className="grid gap-2">
                  {entry.addenda.map((addendum) => (
                    <li key={addendum.id} className="bg-muted/40 grid gap-1 rounded-md border p-3">
                      <span className="text-muted-foreground text-xs">
                        {addendum.author.name} · {format.dateTime(addendum.createdAt)}
                      </span>
                      <PlainText text={addendum.text} />
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          ) : null}
        </div>
        <aside hidden={calm} className="min-w-0">
          <Facts entry={entry} />
        </aside>
      </div>
      {toggle}
    </Page>
  );
}

export function EntryPage({ entryRef }: { entryRef: string }) {
  const query = useEntry(entryRef);
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <EntryView entry={query.data} />;
}
