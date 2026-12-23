import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";
import { formatEntryRef, IMPACTS, REVERSIBILITIES, type EntryRef } from "@hub/shared/api/logbook";
import {
  proposalDraftSchema,
  type DraftValues,
  type ProposalDefaults,
  type ProposalDraftInput,
} from "@hub/shared/api/proposals";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Spinner } from "@meldgrove/ui/spinner";
import { ErrorState, LoadingState } from "@meldgrove/ui/states";
import { useUnsavedInput } from "@/app/unsaved-input";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useFormatter } from "@/lib/format";
import { loadError } from "@/lib/query";
import { useSchemaResolver } from "@/lib/validation";
import { useAct, useDraftValues, useEntry, useProposalDefaults } from "./api";
import {
  EntryPickerField,
  PickerField,
  problemOf,
  SelectField,
  TextAreaField,
  TextInputField,
  useChoices,
  withLinkList,
} from "./form-fields";
import { messages } from "./messages";

type Values = {
  title: string;
  question: string;
  summary: string;
  body: string;
  proposalText: string;
  reversibility: "two_way" | "one_way";
  reversibilityReason: string;
  impact: string;
  deciderId: string;
  consentGiverIds: string[];
  feedbackGiverIds: string[];
  affectedTeamIds: string[];
  teamId: string;
  tagIds: string[];
  feedbackDeadline: string;
  objectionPeriodDays: string;
  supersedesId: string;
  reviewDate: string;
  links: string;
  relatedIds: string[];
};

const schema = z.preprocess(withLinkList, proposalDraftSchema);

function ProposalForm(props: {
  initial: Values;
  defaults: ProposalDefaults;
  related: { id: string; number: number; title: string }[];
  supersedes: { id: string; number: number; title: string }[];
  editing?: { id: string; ref: string };
}) {
  const t = useT(messages);
  const tc = useT(common);
  const format = useFormatter();
  const act = useAct();
  const navigate = useNavigate();
  const choices = useChoices();
  const [problem, setProblem] = useState<string | null>(null);
  const resolver = useSchemaResolver<Values, ProposalDraftInput>(schema);
  const form = useForm<Values, unknown, ProposalDraftInput>({ resolver, defaultValues: props.initial });
  const reversibility = form.watch("reversibility");
  const impact = form.watch("impact");
  const periods = props.defaults[reversibility];

  // One-way proposals have longer minimum periods: move deadlines that became too early.
  useEffect(() => {
    const { feedbackDeadline, objectionPeriodDays } = form.getValues();
    if (feedbackDeadline && feedbackDeadline < periods.minimumFeedbackDeadline)
      form.setValue("feedbackDeadline", periods.feedbackDeadline);
    if (Number(objectionPeriodDays) < periods.minimumObjectionPeriodDays)
      form.setValue("objectionPeriodDays", String(periods.objectionPeriodDays));
  }, [form, periods]);

  const release = useUnsavedInput(form.formState.isDirty);
  const submit = form.handleSubmit(async (input) => {
    setProblem(null);
    try {
      if (props.editing) {
        await act("put", `/proposals/${props.editing.id}`, input);
        toast.success(t("draftSaved"));
        release();
        await navigate({ to: "/logbook/$ref", params: { ref: props.editing.ref } });
      } else {
        const created = await act<EntryRef>("post", "/proposals", input);
        toast.success(t("draftSaved"));
        release();
        await navigate({ to: "/logbook/$ref", params: { ref: formatEntryRef(created.number) } });
      }
    } catch (error) {
      setProblem(problemOf(form, error));
    }
  });

  return (
    <form className="grid gap-6" onSubmit={(event) => void submit(event)} noValidate>
      <Card className="py-5">
        <CardContent className="grid gap-5 px-5">
          <TextInputField form={form} name="title" label={t("titleLabel")} required />
          <TextAreaField
            form={form}
            name="question"
            label={t("question")}
            description={t("questionHint")}
            rows={2}
            required
          />
          <TextAreaField
            form={form}
            name="summary"
            label={t("summary")}
            description={t("proposalSummaryHint")}
            rows={2}
          />
          <TextAreaField
            form={form}
            name="body"
            label={t("context")}
            description={t("contextHint")}
            rows={6}
          />
          <TextAreaField
            form={form}
            name="proposalText"
            label={t("proposalText")}
            description={t("proposalTextHint")}
            rows={8}
          />
          <SelectField
            form={form}
            name="impact"
            label={t("impact")}
            description={
              IMPACTS.includes(impact as never)
                ? t(`impactHint_${impact as (typeof IMPACTS)[number]}`)
                : undefined
            }
            options={[
              { value: "", label: t("choose") },
              ...IMPACTS.map((value) => ({ value, label: t(`impact_${value}`) })),
            ]}
          />
        </CardContent>
      </Card>

      <Card className="py-5">
        <CardContent className="grid gap-5 px-5 md:grid-cols-2">
          <SelectField
            form={form}
            name="reversibility"
            label={t("reversibility")}
            description={reversibility === "one_way" ? t("oneWayHint") : t("twoWayHint")}
            options={REVERSIBILITIES.map((value) => ({ value, label: t(value) }))}
          />
          <PickerField
            form={form}
            name="deciderId"
            label={t("decider")}
            description={t("deciderHint")}
            options={choices.people}
            labels={choices.personLabels}
            searchPlaceholder={t("searchPeople")}
          />
          {reversibility === "one_way" ? (
            <>
              <div className="md:col-span-2">
                <TextAreaField
                  form={form}
                  name="reversibilityReason"
                  label={t("reversibilityReason")}
                  description={t("reversibilityReasonHint")}
                  rows={2}
                />
              </div>
              <PickerField
                form={form}
                name="consentGiverIds"
                label={t("consentGivers")}
                description={t("consentGiversHint")}
                multiple
                options={choices.others}
                labels={choices.personLabels}
                searchPlaceholder={t("searchPeople")}
              />
            </>
          ) : null}
          <PickerField
            form={form}
            name="feedbackGiverIds"
            label={t("feedbackGivers")}
            description={t("feedbackGiversHint")}
            multiple
            options={choices.others}
            labels={choices.personLabels}
            searchPlaceholder={t("searchPeople")}
          />
          <TextInputField
            form={form}
            name="feedbackDeadline"
            type="date"
            label={t("feedbackDeadline")}
            min={periods.minimumFeedbackDeadline}
            description={t("feedbackDeadlineHint", { date: format.date(periods.minimumFeedbackDeadline) })}
          />
          <TextInputField
            form={form}
            name="objectionPeriodDays"
            type="number"
            label={t("objectionPeriod")}
            min={periods.minimumObjectionPeriodDays}
            description={t("objectionPeriodHint", { min: periods.minimumObjectionPeriodDays })}
          />
          <TextInputField
            form={form}
            name="reviewDate"
            type="date"
            label={t("reviewDate")}
            description={t("reviewDateHint")}
          />
          <EntryPickerField
            form={form}
            name="supersedesId"
            label={t("supersedesLabel")}
            description={t("supersedesHint")}
            supersedable
            exclude={props.editing?.id}
            initial={props.supersedes}
          />
        </CardContent>
      </Card>

      <Card className="py-5">
        <CardContent className="grid gap-5 px-5 md:grid-cols-2">
          {choices.ownerTeams.length > 0 || form.getValues("teamId") ? (
            <PickerField
              form={form}
              name="teamId"
              label={t("owningTeam")}
              description={t("owningTeamHint")}
              options={choices.ownerTeams}
              labels={choices.teamLabels}
            />
          ) : null}
          <PickerField
            form={form}
            name="affectedTeamIds"
            label={t("affectedTeams")}
            multiple
            options={choices.teams}
            labels={choices.teamLabels}
          />
          <PickerField
            form={form}
            name="tagIds"
            label={t("tags")}
            multiple
            options={choices.tags}
            labels={choices.tagLabels}
          />
          <EntryPickerField
            form={form}
            name="relatedIds"
            label={t("relatedLabel")}
            multiple
            exclude={props.editing?.id}
            initial={props.related}
          />
          <div className="md:col-span-2">
            <TextAreaField
              form={form}
              name="links"
              label={t("linksLabel")}
              description={t("linksHint")}
              rows={3}
            />
          </div>
        </CardContent>
      </Card>

      <p className="text-muted-foreground text-sm">{t("draftHint")}</p>
      {problem ? (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Spinner /> : null}
          {t("saveDraft")}
        </Button>
        <Button asChild variant="ghost">
          {props.editing ? (
            <Link to="/logbook/$ref" params={{ ref: props.editing.ref }}>
              {tc("cancel")}
            </Link>
          ) : (
            <Link to="/logbook">{tc("cancel")}</Link>
          )}
        </Button>
      </div>
    </form>
  );
}

export function NewProposalPage() {
  const t = useT(messages);
  const choices = useChoices();
  const defaults = useProposalDefaults();
  const initial = useMemo<Values | null>(() => {
    if (!choices.loaded || !defaults.data) return null;
    return {
      title: "",
      question: "",
      summary: "",
      body: "",
      proposalText: "",
      reversibility: "two_way",
      reversibilityReason: "",
      impact: "",
      deciderId: choices.meId,
      consentGiverIds: [],
      feedbackGiverIds: [],
      affectedTeamIds: [],
      teamId: choices.ownerTeamIds[0] ?? "",
      tagIds: [],
      feedbackDeadline: defaults.data.two_way.feedbackDeadline,
      objectionPeriodDays: String(defaults.data.two_way.objectionPeriodDays),
      supersedesId: "",
      reviewDate: "",
      links: "",
      relatedIds: [],
    };
  }, [choices.loaded, choices.meId, choices.ownerTeamIds, defaults.data]);
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("proposeTitle")} description={t("proposeDescription")} />
      {loadError(defaults) ? (
        <ErrorState error={defaults.error} onRetry={() => void defaults.refetch()} />
      ) : initial && defaults.data ? (
        <ProposalForm initial={initial} defaults={defaults.data} related={[]} supersedes={[]} />
      ) : (
        <LoadingState />
      )}
    </Page>
  );
}

function fromDraft(draft: DraftValues): Values {
  return {
    title: draft.title,
    question: draft.question,
    summary: draft.summary ?? "",
    body: draft.body,
    proposalText: draft.proposalText,
    reversibility: draft.reversibility,
    reversibilityReason: draft.reversibilityReason,
    impact: draft.impact ?? "",
    deciderId: draft.deciderId,
    consentGiverIds: draft.consentGiverIds,
    feedbackGiverIds: draft.feedbackGiverIds,
    affectedTeamIds: draft.affectedTeamIds,
    teamId: draft.teamId ?? "",
    tagIds: draft.tagIds,
    feedbackDeadline: draft.feedbackDeadline,
    objectionPeriodDays: String(draft.objectionPeriodDays),
    supersedesId: draft.supersedes?.id ?? "",
    reviewDate: draft.reviewDate ?? "",
    links: draft.links.join("\n"),
    relatedIds: draft.related.map((entry) => entry.id),
  };
}

export function EditProposalPage({ entryRef }: { entryRef: string }) {
  const t = useT(messages);
  const entry = useEntry(entryRef);
  const draft = useDraftValues(entryRef, entry.data?.status === "draft");
  const defaults = useProposalDefaults();
  const choices = useChoices();
  // Once open, the form stays with the typed text, also when the draft was submitted in another tab.
  const [opened, setOpened] = useState(false);
  const failed = loadError(entry, draft, defaults);
  if (failed) return <ErrorState error={failed} />;
  if (!opened && entry.data && entry.data.status !== "draft")
    return <Navigate to="/logbook/$ref" params={{ ref: entryRef }} />;
  if (!entry.data || !draft.data || !defaults.data || !choices.loaded) return <LoadingState />;
  if (!opened) setOpened(true);
  const ref = formatEntryRef(entry.data.number);
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("editDraftTitle", { ref })} description={t("draftHint")} />
      <ProposalForm
        initial={fromDraft(draft.data)}
        defaults={defaults.data}
        related={draft.data.related}
        supersedes={draft.data.supersedes ? [draft.data.supersedes] : []}
        editing={{ id: entry.data.id, ref }}
      />
    </Page>
  );
}
