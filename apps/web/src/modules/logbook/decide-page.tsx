import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArrowLeft, Gavel } from "lucide-react";
import { formatEntryRef } from "@hub/shared/api/logbook";
import {
  publishSchema,
  type EntryDetail,
  type ProposalView,
  type PublishInput,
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
import { useSchemaResolver } from "@/lib/validation";
import { useAct, useEntry } from "./api";
import { PersonalDataField, problemOf, TextAreaField, TextInputField } from "./form-fields";
import { messages } from "./messages";
import { PlainText } from "./parts";

type Values = {
  summary: string;
  finalText: string;
  rationale: string;
  objectionHandling: string;
  effectiveDate: string;
  version: number;
  personalDataConfirmed: boolean;
};

/** `version`: the one the decision is written on. The server refuses it once there is a newer one. */
function DecideForm(props: { entry: EntryDetail; proposal: ProposalView; version: number }) {
  const { entry, proposal, version } = props;
  const t = useT(messages);
  const tc = useT(common);
  const act = useAct();
  const navigate = useNavigate();
  const ref = formatEntryRef(entry.number);
  const [problem, setProblem] = useState<string | null>(null);
  const current = proposal.versions.at(-1);
  const form = useForm<Values, unknown, PublishInput>({
    resolver: useSchemaResolver<Values, PublishInput>(publishSchema),
    defaultValues: {
      summary: entry.summary,
      finalText: current?.text ?? "",
      rationale: entry.rationale,
      objectionHandling: "",
      effectiveDate: "",
      version,
      personalDataConfirmed: false,
    },
  });
  const release = useUnsavedInput(form.formState.isDirty);
  const submit = form.handleSubmit(async (input) => {
    setProblem(null);
    try {
      await act("post", `/proposals/${entry.id}/publish`, input);
      toast.success(t("decisionPublished"));
      release();
      await navigate({ to: "/logbook/$ref", params: { ref } });
    } catch (error) {
      // The server refuses an older version with a message on the (hidden) version.
      setProblem(problemOf(form, error, ["version"]));
    }
  });

  return (
    <form className="grid gap-5" onSubmit={(event) => void submit(event)} noValidate>
      <TextAreaField
        form={form}
        name="summary"
        label={t("summaryOfDecision")}
        description={t("summaryHint")}
        rows={2}
        required
      />
      <TextAreaField
        form={form}
        name="finalText"
        label={t("finalText")}
        description={t("finalTextHint")}
        rows={8}
        required
      />
      <TextAreaField
        form={form}
        name="rationale"
        label={t("rationale")}
        description={t("rationaleHint")}
        rows={4}
        required
      />
      {proposal.objectionHandlingRequired || proposal.objections.length > 0 ? (
        <TextAreaField
          form={form}
          name="objectionHandling"
          label={t("objectionHandling")}
          description={t("objectionHandlingHint")}
          rows={4}
          required={proposal.objectionHandlingRequired}
        />
      ) : null}
      <TextInputField
        form={form}
        name="effectiveDate"
        type="date"
        label={t("effectiveDate")}
        description={t("effectiveDateHint")}
      />
      <PersonalDataField form={form} />
      {proposal.currentVersion !== version ? (
        <Alert variant="destructive">
          <AlertDescription>
            {t("newVersionWhileDeciding", { number: proposal.currentVersion })}
          </AlertDescription>
        </Alert>
      ) : null}
      {problem ? (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Spinner /> : <Gavel />}
          {t("publishDecision")}
        </Button>
        <Button asChild variant="ghost">
          <Link to="/logbook/$ref" params={{ ref }}>
            {tc("cancel")}
          </Link>
        </Button>
      </div>
    </form>
  );
}

function DecideView({ entry }: { entry: EntryDetail }) {
  const t = useT(messages);
  const tc = useT(common);
  const ref = formatEntryRef(entry.number);
  const proposal = entry.proposal;
  // Once open, the form stays, whatever is read later: a new version or another decider never
  // takes the typed text away.
  const [version, setVersion] = useState<number | null>(null);
  if (version === null && proposal?.permissions.publish) setVersion(proposal.currentVersion);
  return (
    <Page className="max-w-3xl">
      <PageHeader
        title={t("decideTitle", { ref })}
        description={t("decideHint", { number: version ?? proposal?.currentVersion ?? 1 })}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/logbook/$ref" params={{ ref }}>
              <ArrowLeft />
              {tc("back")}
            </Link>
          </Button>
        }
      />
      <Card className="py-4">
        <CardContent className="grid gap-2 px-4">
          <p className="font-medium">{entry.title}</p>
          {proposal ? <PlainText text={proposal.question} /> : null}
        </CardContent>
      </Card>
      {proposal && version !== null ? (
        <DecideForm entry={entry} proposal={proposal} version={version} />
      ) : (
        <Alert>
          <AlertDescription>{t("notReadyToDecide")}</AlertDescription>
        </Alert>
      )}
    </Page>
  );
}

export function DecidePage({ entryRef }: { entryRef: string }) {
  const query = useEntry(entryRef);
  if (query.isPending) return <LoadingState />;
  if (!query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <DecideView entry={query.data} />;
}
