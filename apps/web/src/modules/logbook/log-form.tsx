import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";
import {
  formatEntryRef,
  HOW_DECIDED,
  IMPACTS,
  logInputSchema,
  noteInputSchema,
  REVERSIBILITIES,
  type EntryRef,
  type LogInput,
  type NoteInput,
  type NoteValues,
} from "@hub/shared/api/logbook";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Spinner } from "@meldgrove/ui/spinner";
import { ErrorState, LoadingState } from "@meldgrove/ui/states";
import { useUnsavedInput } from "@/app/unsaved-input";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { loadError } from "@/lib/query";
import { useSchemaResolver } from "@/lib/validation";
import { useAct, useEntry, useNoteValues } from "./api";
import {
  EntryPickerField,
  PersonalDataField,
  PickerField,
  problemOf,
  SelectField,
  TextAreaField,
  TextInputField,
  useChoices,
  withLinkList,
} from "./form-fields";
import { messages } from "./messages";
import { EditProposalPage } from "./proposal-form";

export type LogType = "update" | "learning" | "decision";

type Values = {
  type: LogType;
  title: string;
  summary: string;
  body: string;
  rationale: string;
  impact: string;
  teamId: string;
  affectedTeamIds: string[];
  tagIds: string[];
  links: string;
  relatedIds: string[];
  decisionText: string;
  reversibility: string;
  reversibilityReason: string;
  howDecided: string;
  deciderId: string;
  involvedIds: string[];
  decidedOn: string;
  effectiveDate: string;
  reviewDate: string;
  supersedesId: string;
  personalDataConfirmed: boolean;
};

const createSchema = z.preprocess(withLinkList, logInputSchema);
const editSchema = z.preprocess(withLinkList, noteInputSchema);

function LogForm(props: {
  initial: Values;
  related: { id: string; number: number; title: string }[];
  editing?: { id: string; ref: string };
}) {
  const t = useT(messages);
  const tc = useT(common);
  const act = useAct();
  const navigate = useNavigate();
  const choices = useChoices();
  const [problem, setProblem] = useState<string | null>(null);
  const resolver = useSchemaResolver<Values, LogInput | NoteInput>(props.editing ? editSchema : createSchema);
  const form = useForm<Values, unknown, LogInput | NoteInput>({ resolver, defaultValues: props.initial });
  const type = form.watch("type");
  const reversibility = form.watch("reversibility");
  const impact = form.watch("impact");
  const isDecision = type === "decision";

  const release = useUnsavedInput(form.formState.isDirty);
  const submit = form.handleSubmit(async (input) => {
    setProblem(null);
    try {
      if (props.editing) {
        const { revision } = await act<{ revision: number | null }>(
          "put",
          `/entries/${props.editing.id}/note`,
          input,
        );
        toast.success(revision === null ? t("noChanges") : t("revisionSaved", { number: revision }));
        release();
        await navigate({ to: "/logbook/$ref", params: { ref: props.editing.ref } });
      } else {
        const created = await act<EntryRef>("post", "/entries", input);
        const ref = formatEntryRef(created.number);
        toast.success(t("published_toast", { ref }));
        release();
        await navigate({ to: "/logbook/$ref", params: { ref } });
      }
    } catch (error) {
      setProblem(problemOf(form, error));
    }
  });

  const types: LogType[] = props.editing ? ["update", "learning"] : ["update", "learning", "decision"];
  const ownerTeams = choices.ownerTeams;

  return (
    <form className="grid gap-6" onSubmit={(event) => void submit(event)} noValidate>
      <Card className="py-5">
        <CardContent className="grid gap-5 px-5">
          <SelectField
            form={form}
            name="type"
            label={t("type")}
            description={t(`typeHint_${type}`)}
            options={types.map((value) => ({ value, label: t(value) }))}
          />
          <TextInputField form={form} name="title" label={t("titleLabel")} required />
          <TextAreaField
            form={form}
            name="summary"
            label={t("summary")}
            description={t("summaryHint")}
            rows={2}
            required
          />
          {isDecision ? (
            <TextAreaField form={form} name="decisionText" label={t("decisionText")} rows={5} required />
          ) : null}
          <TextAreaField
            form={form}
            name="body"
            label={isDecision ? t("context") : t("body")}
            description={isDecision ? t("contextHint") : t("bodyHint")}
            rows={6}
          />
          <TextAreaField
            form={form}
            name="rationale"
            label={t("rationale")}
            description={isDecision ? t("rationaleHint") : t("learningRationaleHint")}
            rows={4}
            required={isDecision}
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
            required
            options={[
              { value: "", label: t("choose") },
              ...IMPACTS.map((value) => ({ value, label: t(`impact_${value}`) })),
            ]}
          />
        </CardContent>
      </Card>

      {isDecision ? (
        <Card className="py-5">
          <CardContent className="grid gap-5 px-5 md:grid-cols-2">
            <SelectField
              form={form}
              name="howDecided"
              label={t("how")}
              required
              options={HOW_DECIDED.map((value) => ({ value, label: t(`how_${value}`) }))}
            />
            <PickerField
              form={form}
              name="deciderId"
              label={t("decider")}
              required
              options={choices.people}
              labels={choices.personLabels}
              searchPlaceholder={t("searchPeople")}
            />
            <SelectField
              form={form}
              name="reversibility"
              label={t("reversibility")}
              description={reversibility === "one_way" ? t("oneWayHint") : t("twoWayHint")}
              required
              options={REVERSIBILITIES.map((value) => ({ value, label: t(value) }))}
            />
            {reversibility === "one_way" ? (
              <TextAreaField
                form={form}
                name="reversibilityReason"
                label={t("reversibilityReason")}
                description={t("reversibilityReasonHint")}
                rows={2}
                required
              />
            ) : (
              <div className="hidden md:block" />
            )}
            <TextInputField
              form={form}
              name="decidedOn"
              type="date"
              label={t("decidedOnLabel")}
              description={t("decidedOnHint")}
              max={choices.today || undefined}
              required
            />
            <TextInputField
              form={form}
              name="effectiveDate"
              type="date"
              label={t("effectiveDate")}
              description={t("effectiveDateHint")}
            />
            <TextInputField
              form={form}
              name="reviewDate"
              type="date"
              label={t("reviewDate")}
              description={t("reviewDateHint")}
            />
            <PickerField
              form={form}
              name="involvedIds"
              label={t("involvedLabel")}
              multiple
              options={choices.people}
              labels={choices.personLabels}
              searchPlaceholder={t("searchPeople")}
            />
            <div className="md:col-span-2">
              <EntryPickerField
                form={form}
                name="supersedesId"
                label={t("supersedesLabel")}
                description={t("supersedesHint")}
                supersedable
                initial={[]}
              />
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="py-5">
        <CardContent className="grid gap-5 px-5 md:grid-cols-2">
          {ownerTeams.length > 0 || form.getValues("teamId") ? (
            <PickerField
              form={form}
              name="teamId"
              label={t("owningTeam")}
              description={t("owningTeamHint")}
              options={ownerTeams}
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

      <PersonalDataField form={form} />
      {problem ? (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Spinner /> : null}
          {props.editing ? t("saveChanges") : t("publish")}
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

function blank(type: LogType, teamId: string, meId: string, today: string): Values {
  return {
    type,
    title: "",
    summary: "",
    body: "",
    rationale: "",
    impact: "",
    teamId,
    affectedTeamIds: [],
    tagIds: [],
    links: "",
    relatedIds: [],
    decisionText: "",
    reversibility: "two_way",
    reversibilityReason: "",
    howDecided: "role_decision",
    deciderId: meId,
    involvedIds: [],
    decidedOn: today,
    effectiveDate: "",
    reviewDate: "",
    supersedesId: "",
    personalDataConfirmed: false,
  };
}

/** What another module fills in (`/logbook/new?title=…&decision=…&link=…`). */
export type Prefill = { title?: string; decision?: string; link?: string };

export function NewEntryPage({ type, prefill = {} }: { type?: LogType; prefill?: Prefill }) {
  const t = useT(messages);
  const choices = useChoices();
  const { title, decision, link } = prefill;
  const initial = useMemo(
    () =>
      choices.loaded
        ? {
            ...blank(type ?? "update", choices.ownerTeamIds[0] ?? "", choices.meId, choices.today),
            ...(title ? { title } : {}),
            ...(decision ? { decisionText: decision } : {}),
            ...(link ? { links: link } : {}),
          }
        : null,
    [choices.loaded, choices.ownerTeamIds, choices.meId, choices.today, type, title, decision, link],
  );
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("logTitle")} description={t("logDescription")} />
      {initial ? <LogForm key={type ?? "update"} initial={initial} related={[]} /> : <LoadingState />}
    </Page>
  );
}

function fromNote(note: NoteValues, meId: string, today: string): Values {
  return {
    ...blank(note.type, note.teamId ?? "", meId, today),
    title: note.title,
    summary: note.summary,
    body: note.body,
    rationale: note.rationale,
    impact: note.impact ?? "",
    affectedTeamIds: note.affectedTeamIds,
    tagIds: note.tagIds,
    links: note.links.join("\n"),
    relatedIds: note.related.map((entry) => entry.id),
  };
}

export function EditEntryPage({ entryRef }: { entryRef: string }) {
  const t = useT(messages);
  const entry = useEntry(entryRef);
  const isNote = entry.data ? !entry.data.isProposal && entry.data.type !== "decision" : false;
  const note = useNoteValues(entryRef, isNote);
  const choices = useChoices();
  // Drafts are edited with the proposal form.
  if (entry.data?.isProposal) return <EditProposalPage entryRef={entryRef} />;
  // Logged decisions are never edited; corrections are addenda.
  if (entry.data && !isNote) return <Navigate to="/logbook/$ref" params={{ ref: entryRef }} />;
  if (loadError(entry)) return <ErrorState error={entry.error} onRetry={() => void entry.refetch()} />;
  if (loadError(note)) return <ErrorState error={note.error} onRetry={() => void note.refetch()} />;
  if (!entry.data || !note.data || !choices.loaded) return <LoadingState />;
  const ref = formatEntryRef(entry.data.number);
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("editTitle", { ref })} description={t("editDescription")} />
      <LogForm
        initial={fromNote(note.data, choices.meId, choices.today)}
        related={note.data.related}
        editing={{ id: entry.data.id, ref }}
      />
    </Page>
  );
}
