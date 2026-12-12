import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { PlugZap } from "lucide-react";
import {
  AI_DEFAULT_BASE_URLS,
  AI_PROVIDER_KINDS,
  AI_PROVIDER_LABELS,
  type AiProviderKind,
  type AiSettings,
} from "@hub/shared/api/brief";
import type { CheckResult } from "@hub/shared/api/common";
import { Page, PageHeader } from "@/ui/components/page";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/components/card";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/ui/components/field";
import { Input } from "@/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { initialSecret, SecretField, secretPayload, type SecretValue } from "@/ui/components/secret-field";
import { Spinner } from "@/ui/components/spinner";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { ApiError, errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useAiSettings, useCheckAi, useRemoveAiSettings, useSaveAiSettings } from "./api";
import { aiMessages } from "./ai-messages";
import { CheckResultAlert } from "./directory-card";

const EXAMPLES: Partial<Record<AiProviderKind, string>> = {
  mistral: "mistral-large-latest",
  anthropic: "claude-haiku-5-5",
};

function AiForm({ settings }: { settings: AiSettings }) {
  const t = useT(aiMessages);
  const format = useFormatter();
  const id = useId();
  const save = useSaveAiSettings();
  const remove = useRemoveAiSettings();
  const check = useCheckAi();
  const [kind, setKind] = useState<AiProviderKind>(settings.kind ?? "mistral");
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl ?? "");
  const [model, setModel] = useState(settings.model ?? "");
  const stored = settings.configured && settings.apiKeyHint !== null;
  const [secret, setSecret] = useState<SecretValue>(initialSecret(stored));
  const [result, setResult] = useState<CheckResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const fields = save.error instanceof ApiError ? (save.error.fields ?? {}) : {};
  const defaultUrl = AI_DEFAULT_BASE_URLS[kind];
  const submittedUrl = kind === "anthropic" ? null : baseUrl.trim() || null;
  // A key belongs to its provider and address: another one needs its own (the server drops it).
  const keyStored = stored && kind === settings.kind && submittedUrl === settings.baseUrl;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setResult(null);
    save.mutate(
      {
        kind,
        baseUrl: submittedUrl,
        model: model.trim(),
        apiKey: keyStored ? secretPayload(secret) : secretPayload({ ...secret, mode: "replace" }),
      },
      {
        // The form starts again from the saved settings (keyed by updatedAt).
        onSuccess: () => toast.success(t("saved")),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  const runCheck = () =>
    check.mutate(undefined, {
      onSuccess: setResult,
      onError: (error) => toast.error(errorMessage(error)),
    });

  return (
    <Card>
      <form onSubmit={submit} className="contents">
        <CardHeader>
          <CardTitle>
            <h2>{t("model")}</h2>
          </CardTitle>
          <CardDescription>
            {settings.configured && settings.kind && settings.model && settings.updatedAt
              ? t("setUp", {
                  provider: AI_PROVIDER_LABELS[settings.kind],
                  model: settings.model,
                  when: format.relative(settings.updatedAt),
                })
              : t("notSet")}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-kind`}>{t("provider")}</FieldLabel>
              <NativeSelect
                id={`${id}-kind`}
                wrapperClassName="w-full sm:w-80"
                value={kind}
                onChange={(event) => setKind(event.target.value as AiProviderKind)}
              >
                {AI_PROVIDER_KINDS.map((option) => (
                  <NativeSelectOption key={option} value={option}>
                    {AI_PROVIDER_LABELS[option]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {kind !== "anthropic" ? (
              <Field data-invalid={fields.baseUrl ? true : undefined}>
                <FieldLabel htmlFor={`${id}-url`}>{t("baseUrl")}</FieldLabel>
                <Input
                  id={`${id}-url`}
                  type="url"
                  inputMode="url"
                  value={baseUrl}
                  placeholder={defaultUrl ?? "https://llm.example.org/v1"}
                  required={defaultUrl === null}
                  aria-invalid={fields.baseUrl ? true : undefined}
                  onChange={(event) => setBaseUrl(event.target.value)}
                />
                <FieldDescription>
                  {defaultUrl ? t("baseUrlHint", { url: defaultUrl }) : t("baseUrlRequired")}
                </FieldDescription>
                {fields.baseUrl ? <FieldError>{fields.baseUrl}</FieldError> : null}
              </Field>
            ) : null}
            <Field data-invalid={fields.model ? true : undefined}>
              <FieldLabel htmlFor={`${id}-model`}>{t("modelName")}</FieldLabel>
              <Input
                id={`${id}-model`}
                value={model}
                required
                className="font-mono"
                placeholder={EXAMPLES[kind]}
                aria-invalid={fields.model ? true : undefined}
                onChange={(event) => setModel(event.target.value)}
              />
              <FieldDescription>
                {EXAMPLES[kind] ? t("modelHint", { example: EXAMPLES[kind] }) : t("modelHintOther")}
              </FieldDescription>
              {fields.model ? <FieldError>{fields.model}</FieldError> : null}
            </Field>
            <SecretField
              id={`${id}-key`}
              label={t("apiKey")}
              stored={keyStored}
              hint={settings.apiKeyHint}
              value={keyStored ? secret : { mode: "replace", value: secret.value }}
              onChange={setSecret}
              removable={kind === "openai_compatible"}
              error={fields.apiKey}
            />
          </FieldGroup>
          {result ? <CheckResultAlert result={result} /> : null}
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? <Spinner /> : null}
            {t("save")}
          </Button>
          {settings.configured ? (
            <>
              <Button type="button" variant="outline" onClick={runCheck} disabled={check.isPending}>
                {check.isPending ? <Spinner /> : <PlugZap />}
                {t("check")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirming(true)}>
                {t("remove")}
              </Button>
            </>
          ) : null}
        </CardFooter>
      </form>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("removeTitle")}
        description={t("removeText")}
        confirmLabel={t("remove")}
        destructive
        onConfirm={() =>
          remove.mutateAsync(undefined, {
            onSuccess: () => toast.success(t("removed")),
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </Card>
  );
}

/** Administration → AI model: the model for the morning brief. */
export function AiPage() {
  const t = useT(aiMessages);
  const query = useAiSettings();
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={t("description")} />
      {query.isPending ? (
        <LoadingState />
      ) : query.isError || !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <AiForm key={query.data.updatedAt ?? "none"} settings={query.data} />
      )}
    </Page>
  );
}
