import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Connection, ConnectResult, Provider } from "@hub/shared/api/connections";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { Skeleton } from "@/ui/components/skeleton";
import { ErrorState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useConnect, useConnections, useDisconnect } from "./api";
import { CrmRow } from "./crm-account";
import { messages } from "./messages";

const NAMES: Record<Provider, string> = { google: "Google", notion: "Notion" };

/** Starts connecting an account; the provider sends the person back to My settings. */
export function ConnectButton(props: {
  provider: Provider;
  again?: boolean;
  variant?: "default" | "outline";
  size?: "default" | "sm";
}) {
  const t = useT(messages);
  const connect = useConnect();
  return (
    <Button
      type="button"
      variant={props.variant ?? "default"}
      size={props.size ?? "default"}
      disabled={connect.isPending || connect.isSuccess}
      onClick={() => connect.mutate(props.provider, { onError: (error) => toast.error(errorMessage(error)) })}
    >
      {props.again ? t("reconnect") : t("connect")}
    </Button>
  );
}

function ConnectionRow({ connection }: { connection: Connection }) {
  const t = useT(messages);
  const disconnect = useDisconnect();
  const [confirming, setConfirming] = useState(false);
  const provider = NAMES[connection.provider];
  const missing = connection.missing.map((permission) => t(`permission_${permission}`)).join(", ");
  let state: string;
  if (!connection.available && connection.status === null) state = t("notAvailable");
  else if (connection.status === "reconnect")
    state = t("needsReconnect", { account: connection.account ?? provider });
  else if (connection.status === "connected")
    state = t("connectedAs", { account: connection.account ?? provider });
  else state = t("notConnected");
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-64">
        <h3 className="font-medium">{t(connection.provider)}</h3>
        <p className="text-muted-foreground text-sm">{t(`${connection.provider}Hint`)}</p>
        <p className="mt-1 text-sm break-words">{state}</p>
        {connection.status === "connected" && missing ? (
          <p className="text-destructive mt-1 text-sm">{t("missing", { permissions: missing })}</p>
        ) : null}
        {connection.provider === "notion" && connection.available && connection.status === null ? (
          <p className="text-muted-foreground mt-1 text-sm">{t("notionShareHint")}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2">
        {connection.available && (connection.status !== "connected" || missing) ? (
          <ConnectButton provider={connection.provider} again={connection.status !== null} />
        ) : null}
        {connection.status !== null ? (
          <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
            {t("disconnect")}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("disconnectTitle", { provider })}
        description={t("disconnectText", { provider })}
        confirmLabel={t("disconnect")}
        destructive
        onConfirm={() =>
          disconnect.mutateAsync(connection.provider, {
            onSuccess: () => toast.success(t("disconnected", { provider })),
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </li>
  );
}

/** My settings: the accounts the person connected for their overview. */
export function ConnectionsCard() {
  const t = useT(messages);
  const connections = useConnections();
  return (
    <Card id="connections">
      <CardHeader>
        <CardTitle>
          <h2>{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {connections.isPending ? (
          <div className="grid gap-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : connections.isError ? (
          <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
        ) : (
          <ul className="divide-y">
            {connections.data.items.map((connection) => (
              <ConnectionRow key={connection.provider} connection={connection} />
            ))}
            {connections.data.crm ? <CrmRow crm={connections.data.crm} /> : null}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Tells the person how connecting went, once, when the provider sent them back. */
export function useConnectResult(
  result: { provider?: Provider | "crm"; connection?: ConnectResult },
  clear: () => void,
) {
  const t = useT(messages);
  const shown = useRef(false);
  useEffect(() => {
    if (!result.provider || !result.connection || shown.current) return;
    shown.current = true;
    const provider = result.provider === "crm" ? "CRM" : NAMES[result.provider];
    if (result.connection === "connected") toast.success(t("connected", { provider }));
    else if (result.connection === "cancelled") toast.info(t("cancelled", { provider }));
    else toast.error(t("failed", { provider }));
    clear();
  }, [result.provider, result.connection, clear, t]);
}
