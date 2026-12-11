import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { RETENTION_MONTHS_MAX, type MeetingSettings } from "@hub/shared/api/meetings";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Field, FieldDescription, FieldLabel } from "@/ui/components/field";
import { Input } from "@/ui/components/input";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { Textarea } from "@/ui/components/textarea";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { errorMessage } from "@/lib/api";
import { useMeetingAction, useMeetingSettings } from "./api";
import { messages } from "./messages";

function SettingsForm({ settings }: { settings: MeetingSettings }) {
  const t = useT(messages);
  const tc = useT(common);
  const act = useMeetingAction();
  const [domains, setDomains] = useState(settings.internalDomains.join("\n"));
  const [months, setMonths] = useState(settings.retentionMonths?.toString() ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    setPending(true);
    try {
      await act("put", "/settings", {
        internalDomains: domains
          .split(/[\s,]+/)
          .map((domain) => domain.trim())
          .filter(Boolean),
        retentionMonths: months.trim() ? Number(months) : null,
      });
      toast.success(t("settingsSaved"));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)}>
      <Card>
        <CardContent className="grid gap-5">
          {problem ? (
            <Alert variant="destructive">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          ) : null}
          <Field>
            <FieldLabel htmlFor="meetings-domains">{t("domains")}</FieldLabel>
            <Textarea
              id="meetings-domains"
              rows={4}
              value={domains}
              placeholder="example.org"
              onChange={(event) => setDomains(event.target.value)}
            />
            <FieldDescription>
              {t("domainsHint", { domains: settings.peopleDomains.join(", ") || "–" })}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="meetings-retention">{t("retention")}</FieldLabel>
            <div className="flex items-center gap-2">
              <Input
                id="meetings-retention"
                className="w-28"
                type="number"
                min={1}
                max={RETENTION_MONTHS_MAX}
                value={months}
                onChange={(event) => setMonths(event.target.value)}
              />
              <span className="text-sm">{t("months")}</span>
            </div>
            <FieldDescription>{t("retentionHint")}</FieldDescription>
          </Field>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : null}
              {tc("save")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}

/** Administration → Meetings settings. */
export function MeetingsAdminPage() {
  const t = useT(messages);
  const query = useMeetingSettings();
  return (
    <Page className="max-w-2xl">
      <PageHeader title={t("settingsTitle")} description={t("settingsDescription")} />
      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <SettingsForm settings={query.data} />
      )}
    </Page>
  );
}
