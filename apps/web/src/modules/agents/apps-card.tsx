import { useState } from "react";
import { toast } from "sonner";
import type { ConnectedApp } from "@hub/shared/api/agents";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { CopyButton } from "@/ui/components/copy-button";
import { Skeleton } from "@/ui/components/skeleton";
import { ErrorState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useConnectedApps, useDisconnectApp } from "./api";
import { appsMessages as messages } from "./messages";

function AppRow({ app }: { app: ConnectedApp }) {
  const t = useT(messages);
  const format = useFormatter();
  const disconnect = useDisconnectApp();
  const [confirming, setConfirming] = useState(false);
  const used = app.lastUsedAt ? t("lastUsed", { date: format.relative(app.lastUsedAt) }) : t("neverUsed");
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <h3 className="font-medium break-words">
          {app.name}
          {app.crm ? (
            <span className="text-muted-foreground ml-2 text-sm font-normal">{t("crm")}</span>
          ) : null}
          {app.clientHost ? (
            <span className="text-muted-foreground ml-2 font-mono text-xs font-normal">{app.clientHost}</span>
          ) : null}
        </h3>
        <p className="text-muted-foreground text-sm">
          <span title={format.dateTime(app.connectedAt)}>
            {t("connectedAt", { date: format.relative(app.connectedAt) })}
          </span>
          {" · "}
          {used}
        </p>
      </div>
      <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
        {t("disconnect")}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("disconnectTitle", { app: app.name })}
        description={t("disconnectText", { app: app.name })}
        confirmLabel={t("disconnect")}
        destructive
        onConfirm={() =>
          disconnect.mutateAsync(app.id, {
            onSuccess: () => toast.success(t("disconnected", { app: app.name })),
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </li>
  );
}

/** My settings: how to connect Claude, Le Chat or ChatGPT, and the apps the person connected. */
export function ConnectedAppsCard() {
  const t = useT(messages);
  const apps = useConnectedApps();
  return (
    <Card id="ai-apps">
      <CardHeader>
        <CardTitle>
          <h2>{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {apps.isPending ? (
          <div className="grid gap-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-10" />
          </div>
        ) : apps.isError ? (
          <ErrorState error={apps.error} onRetry={() => void apps.refetch()} />
        ) : (
          <>
            <section className="space-y-2 text-sm">
              <h3 className="font-medium">{t("howTitle")}</h3>
              <p className="text-muted-foreground">{t("how")}</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{t("address")}</span>
                <code className="bg-muted rounded px-2 py-1 font-mono break-all">{apps.data.mcpUrl}</code>
                <CopyButton text={apps.data.mcpUrl} />
              </div>
            </section>
            {apps.data.items.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t("none")}</p>
            ) : (
              <ul className="divide-y">
                {apps.data.items.map((app) => (
                  <AppRow key={app.id} app={app} />
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
