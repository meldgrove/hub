import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import {
  MINIMUM_PERIODS,
  PERIOD_MAX,
  processSettingsSchema,
  REVERSIBILITIES,
  type ProcessSettings,
  type TagList,
} from "@hub/shared/api/logbook";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Field, FieldError, FieldLabel } from "@meldgrove/ui/field";
import { Input } from "@meldgrove/ui/input";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Spinner } from "@meldgrove/ui/spinner";
import { ErrorState, LoadingState } from "@meldgrove/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@meldgrove/ui/table";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { errorMessage } from "@/lib/api";
import { loadError } from "@/lib/query";
import { useSchemaResolver } from "@/lib/validation";
import { timeZones } from "@/lib/time-zones";
import { useAct, useAdminTags, useProcessSettings } from "./api";
import { FormDialog } from "./form-dialog";
import { problemOf, SelectField, TextInputField } from "./form-fields";
import { messages } from "./messages";

function TagName(props: { label: string; value: string; onChange: (value: string) => void; error?: string }) {
  return (
    <Field data-invalid={props.error ? true : undefined}>
      <FieldLabel htmlFor="logbook-tag-name">{props.label}</FieldLabel>
      <Input
        id="logbook-tag-name"
        value={props.value}
        required
        maxLength={40}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.error ? <FieldError>{props.error}</FieldError> : null}
    </Field>
  );
}

function TagsCard({ tags }: { tags: TagList["items"] }) {
  const t = useT(messages);
  const act = useAct();
  const [name, setName] = useState("");
  const toggle = (id: string, active: boolean) =>
    act("patch", `/admin/tags/${id}`, { active }).then(
      () => toast.success(t("tagSaved")),
      (error: unknown) => toast.error(errorMessage(error)),
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("tagsTitle")}</h2>
        </CardTitle>
        <CardDescription>{t("tagsHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div>
          <FormDialog
            trigger={
              <Button size="sm" variant="outline">
                <Plus />
                {t("newTag")}
              </Button>
            }
            title={t("newTag")}
            submitLabel={t("addTag")}
            done={t("tagSaved")}
            onOpen={() => setName("")}
            onSubmit={() => act("post", "/admin/tags", { name })}
          >
            {(problems) => (
              <TagName label={t("tagName")} value={name} onChange={setName} error={problems.fields.name} />
            )}
          </FormDialog>
        </div>
        {tags.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noTags")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("tagName")}</TableHead>
                <TableHead className="text-right">{t("entries")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead className="sr-only">{t("rename")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tags.map((tag) => (
                <TableRow key={tag.id}>
                  <TableCell className="font-medium">{tag.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{tag.entries}</TableCell>
                  <TableCell>
                    {tag.active ? (
                      <Badge variant="secondary">{t("active")}</Badge>
                    ) : (
                      <Badge variant="outline">{t("inactive")}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <FormDialog
                      trigger={
                        <Button size="sm" variant="ghost">
                          {t("rename")}
                        </Button>
                      }
                      title={t("rename")}
                      submitLabel={t("rename")}
                      done={t("tagSaved")}
                      onOpen={() => setName(tag.name)}
                      onSubmit={() => act("patch", `/admin/tags/${tag.id}`, { name })}
                    >
                      {(problems) => (
                        <TagName
                          label={t("tagName")}
                          value={name}
                          onChange={setName}
                          error={problems.fields.name}
                        />
                      )}
                    </FormDialog>
                    <Button size="sm" variant="ghost" onClick={() => void toggle(tag.id, !tag.active)}>
                      {tag.active ? t("deactivate") : t("activate")}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

type Values = {
  periods: {
    two_way: { feedback: number; objection: number };
    one_way: { feedback: number; objection: number };
  };
  timeZone: string;
};

function ProcessCard({ settings }: { settings: ProcessSettings }) {
  const t = useT(messages);
  const tc = useT(common);
  const act = useAct();
  const [problem, setProblem] = useState<string | null>(null);
  const zones = useMemo(() => timeZones(settings.timeZone), [settings.timeZone]);
  const form = useForm<Values, unknown, ProcessSettings>({
    resolver: useSchemaResolver<Values, ProcessSettings>(processSettingsSchema),
    defaultValues: settings,
  });
  const submit = form.handleSubmit(async (input) => {
    setProblem(null);
    try {
      await act("put", "/admin/settings", input);
      form.reset(input);
      toast.success(tc("saved"));
    } catch (error) {
      setProblem(problemOf(form, error));
    }
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("processTitle")}</h2>
        </CardTitle>
        <CardDescription>{t("processHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-6" onSubmit={(event) => void submit(event)} noValidate>
          {REVERSIBILITIES.map((type) => (
            <fieldset key={type} className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-medium">{t(type)}</legend>
              {(["feedback", "objection"] as const).map((phase) => (
                <TextInputField
                  key={phase}
                  form={form}
                  name={`periods.${type}.${phase}`}
                  type="number"
                  min={MINIMUM_PERIODS[type][phase]}
                  max={PERIOD_MAX}
                  label={phase === "feedback" ? t("feedbackDays") : t("objectionDays")}
                  description={t("minimum", { min: MINIMUM_PERIODS[type][phase] })}
                  valueAsNumber
                />
              ))}
            </fieldset>
          ))}
          <SelectField
            form={form}
            name="timeZone"
            label={t("timeZone")}
            description={t("timeZoneHint")}
            options={zones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))}
          />
          {problem ? (
            <Alert variant="destructive">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          ) : null}
          <div>
            <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
              {form.formState.isSubmitting ? <Spinner /> : null}
              {tc("save")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function LogbookAdminPage() {
  const t = useT(messages);
  const tags = useAdminTags();
  const settings = useProcessSettings();
  return (
    <Page className="max-w-4xl">
      <PageHeader title={t("adminTitle")} description={t("adminDescription")} />
      {settings.isPending ? (
        <LoadingState />
      ) : settings.isError ? (
        <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <ProcessCard settings={settings.data} />
      )}
      {loadError(tags) ? (
        <ErrorState error={tags.error} onRetry={() => void tags.refetch()} />
      ) : !tags.data ? (
        <LoadingState />
      ) : (
        <TagsCard tags={tags.data.items} />
      )}
    </Page>
  );
}
