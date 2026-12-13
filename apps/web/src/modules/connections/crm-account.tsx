import { useState } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import type { CrmAccount } from "@hub/shared/api/crm";
import { useT } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import { refreshAiApps } from "@/modules/agents";
import { Button } from "@meldgrove/ui/button";
import { ConfirmDialog } from "@meldgrove/ui/confirm-dialog";
import { useConnect, useConnections } from "./api";
import { crmMessages } from "./crm-messages";
import { messages } from "./messages";

export function refreshCrm(client: QueryClient) {
  for (const key of ["connections", "crm-follow-ups"]) {
    void client.invalidateQueries({ queryKey: [key] });
  }
  void refreshAiApps(client);
}

/** An explicit destination. Ordinary Hub search never contacts CRM. */
export function CrmLink() {
  const t = useT(crmMessages);
  const { data } = useConnections();
  return data?.crm?.connected ? (
    <Link to="/crm" className="text-sm font-medium hover:underline">
      {t("title")}
    </Link>
  ) : null;
}

export function CrmRow({ crm }: { crm: CrmAccount }) {
  const t = useT(crmMessages);
  const common = useT(messages);
  const client = useQueryClient();
  const connect = useConnect();
  const [confirming, setConfirming] = useState(false);
  const change = useMutation({
    mutationFn: (decision: { id: string; approve: boolean } | null) =>
      decision ? api.post<void>("/connections/crm/confirm", decision) : api.delete("/connections/crm"),
    onSettled: () => refreshCrm(client),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const busy = change.isPending || connect.isPending || connect.isSuccess;
  const { pending, account, origin } = crm;
  const state = !origin
    ? t("disabled")
    : crm.connected && account
      ? common("connectedAs", { account })
      : account
        ? common("needsReconnect", { account })
        : common("notConnected");
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4 last:pb-0">
      <div className="min-w-0 flex-1 basis-64 break-words">
        <h3 className="font-medium">{t("title")}</h3>
        {origin ? <p className="text-muted-foreground text-sm">{t("hint", { origin })}</p> : null}
        <p className="mt-1 text-sm">{state}</p>
        {(pending?.followUps || (!pending && crm.followUps)) && <p className="text-sm">{t("permission")}</p>}
        {origin && !pending && !crm.followUps && (
          <p className="text-muted-foreground mt-1 text-sm">{t("optIn")}</p>
        )}
        {pending && origin ? (
          <p className="mt-2 font-medium">{t("confirm", { name: pending.name, origin })}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {pending ? (
          <>
            <Button disabled={busy} onClick={() => change.mutate({ id: pending.id, approve: true })}>
              {t("approve")}
            </Button>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => change.mutate({ id: pending.id, approve: false })}
            >
              {t("cancel")}
            </Button>
          </>
        ) : (
          <>
            {crm.connected ? (
              <Link to="/crm" className="text-sm font-medium hover:underline">
                {t("search")}
              </Link>
            ) : origin ? (
              <Button
                disabled={busy}
                onClick={() =>
                  connect.mutate("crm", { onError: (error) => toast.error(errorMessage(error)) })
                }
              >
                {common(account ? "reconnect" : "connect")}
              </Button>
            ) : null}
            {origin && !crm.followUps && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  connect.mutate("crm/follow-ups", { onError: (error) => toast.error(errorMessage(error)) })
                }
              >
                {t("connectBoth")}
              </Button>
            )}
            {account ? (
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(true)}>
                {common("disconnect")}
              </Button>
            ) : null}
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("disconnect")}
        description={t("stops")}
        confirmLabel={common("disconnect")}
        destructive
        onConfirm={() => change.mutateAsync(null)}
      />
    </li>
  );
}
