import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { CrmPolicy, CrmPolicyInput } from "@hub/shared/api/crm";
import { useT } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardFooter } from "@/ui/components/card";
import { Page, PageHeader } from "@/ui/components/page";
import { Switch } from "@/ui/components/switch";
import { LoadingState, ErrorState } from "@/ui/components/states";
import { refreshCrm } from "./crm-account";
import { crmMessages } from "./crm-messages";

const queryKey = ["crm-policy"];
const path = "/connections/crm/policy";

function Choices({ policy }: { policy: CrmPolicy }) {
  const t = useT(crmMessages);
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(policy.enabled);
  const [ai, setAi] = useState(policy.ai);
  const save = useMutation({
    mutationFn: (input: CrmPolicyInput) => api.put<CrmPolicy>(path, input),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      refreshCrm(client);
      toast.success(t("saved"));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Card>
      <CardContent className="space-y-6">
        <label className="flex items-start gap-4">
          <Switch
            aria-label={t("people")}
            checked={enabled}
            disabled={save.isPending}
            onCheckedChange={(value) => {
              setEnabled(value);
              if (!value) setAi(false);
            }}
          />
          <span className="text-sm font-medium">
            {t("people")}
            <span className="text-muted-foreground mt-1 block font-normal">{t("peopleHint")}</span>
          </span>
        </label>
        <label className="flex items-start gap-4">
          <Switch
            aria-label={t("ai")}
            checked={ai}
            disabled={!enabled || save.isPending}
            onCheckedChange={setAi}
          />
          <span className="text-sm font-medium">
            {t("ai")}
            <span className="text-muted-foreground mt-1 block font-normal">{t("aiHint")}</span>
          </span>
        </label>
      </CardContent>
      <CardFooter>
        <Button
          disabled={save.isPending || (enabled === policy.enabled && ai === policy.ai)}
          onClick={() => save.mutate({ enabled, ai })}
        >
          {t("save")}
        </Button>
      </CardFooter>
    </Card>
  );
}

export function CrmAdminPage() {
  const t = useT(crmMessages);
  const policy = useQuery({ queryKey, queryFn: ({ signal }) => api.get<CrmPolicy>(path, undefined, signal) });
  if (policy.isPending) return <LoadingState />;
  if (policy.isError) return <ErrorState error={policy.error} onRetry={() => void policy.refetch()} />;
  const { origin } = policy.data;
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={origin ? t("admin", { origin }) : t("configure")} />
      {origin ? <Choices key={JSON.stringify(policy.data)} policy={policy.data} /> : null}
    </Page>
  );
}
