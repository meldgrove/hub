import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Button } from "@meldgrove/ui/button";
import { Input } from "@meldgrove/ui/input";
import { names, type SwitchCommand, type PairStatus } from "@hub/shared/api/switcher";
import { useMe } from "@/hooks/use-me";
import { defineMessages, useT } from "@/i18n";
import { api } from "@/lib/api";
const messages = defineMessages({
  en: {
    title: "App switcher",
    description:
      "Connect each app once for everyone. People see only the apps they can open. This shares no records or AI permissions.",
    empty: "Ask the server operator to configure approved app addresses.",
    help: "Create a code in the other app with the same superadmin account, then enter it here within 10 minutes.",
    code: "Connection code",
    connect: "Connect",
    remove: "Disconnect",
    connected: "Connected",
    error: "Could not connect. Check both superadmin accounts and try a fresh code.",
    failed: "Could not load connections.",
    loading: "Loading apps…",
    removeError: "Could not disconnect. Try again.",
  },
  de: {
    title: "App-Wechsel",
    description:
      "Verbinde jede App einmal für alle. Jede Person sieht nur die Apps, auf die sie Zugriff hat. Daten und KI-Rechte bleiben getrennt.",
    empty: "Bitte den Serverbetrieb, erlaubte App-Adressen zu hinterlegen.",
    help: "Erstelle in der anderen App mit demselben Superadmin-Konto einen Code. Gib ihn hier innerhalb von 10 Minuten ein.",
    code: "Verbindungscode",
    connect: "Verbinden",
    remove: "Trennen",
    connected: "Verbunden",
    error: "Verbindung fehlgeschlagen. Prüfe beide Superadmin-Konten und verwende einen neuen Code.",
    failed: "Verbindungen konnten nicht geladen werden.",
    loading: "Apps werden geladen…",
    removeError: "Trennen fehlgeschlagen. Versuche es erneut.",
  },
});
export function SwitchPage() {
  const me = useMe();
  const t = useT(messages);
  const query = useQuery({
    queryKey: ["app-pairs", me.id],
    queryFn: () => api.get<{ peers: PairStatus[] }>("/switcher/settings"),
    enabled: me.role === "superadmin",
    retry: false,
    gcTime: 0,
  });
  if (me.role !== "superadmin") return null;
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={t("description")} />
      {query.isPending ? (
        <p role="status">{t("loading")}</p>
      ) : query.isError ? (
        <p role="alert">{t("failed")}</p>
      ) : query.data.peers.length ? (
        query.data.peers.map((peer) => <Connection key={me.id + peer.id + peer.origin} peer={peer} />)
      ) : (
        <p>{t("empty")}</p>
      )}
    </Page>
  );
}
function Connection({ peer }: { peer: PairStatus }) {
  const t = useT(messages);
  const [code, setCode] = useState("");
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (cmd: SwitchCommand) => api.post("/switcher", cmd),
    gcTime: 0,
    retry: false,
    onSuccess: async () => {
      setCode("");
      await Promise.all(
        ["app-pairs", "app-switch"].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Meldgrove {names[peer.id]}</CardTitle>
        <CardDescription className="break-all">{peer.origin}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {peer.connected ? (
          <div className="flex items-center justify-between gap-3">
            <span role="status">{t("connected")}</span>
            <Button
              variant="outline"
              disabled={change.isPending}
              onClick={() => change.mutate({ app: peer.id, action: "disconnect" })}
            >
              {t("remove")}
            </Button>
          </div>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate({ app: peer.id, action: "connect", code: code.trim() });
              setCode("");
            }}
          >
            <p>{t("help")}</p>
            <div className="flex flex-wrap gap-2">
              <Input
                type="password"
                className="min-w-40 flex-1"
                autoComplete="off"
                aria-label={names[peer.id] + " · " + t("code")}
                placeholder={t("code")}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <Button type="submit" disabled={change.isPending || !code.trim()}>
                {t("connect")}
              </Button>
            </div>
          </form>
        )}
        {change.isError && <p role="alert">{t(peer.connected ? "removeError" : "error")}</p>}
      </CardContent>
    </Card>
  );
}
