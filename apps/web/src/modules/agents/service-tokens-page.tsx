import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { KeyRound, Plus, TriangleAlert } from "lucide-react";
import type { ServiceToken, TokenTeam } from "@hub/shared/api/agents";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { CopyButton } from "@/ui/components/copy-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/ui/components/field";
import { Input } from "@/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { OptionPicker } from "@/ui/components/option-picker";
import { Page, PageHeader } from "@/ui/components/page";
import { SecretInput } from "@/ui/components/secret-input";
import { Spinner } from "@/ui/components/spinner";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/ui/components/table";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { ApiError, errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useCreateServiceToken, useRevokeServiceToken, useServiceTokens, useServiceTokenTeams } from "./api";
import { tokensMessages as messages } from "./messages";

const EXPIRY = ["30", "90", "365", "never"] as const;
type Expiry = (typeof EXPIRY)[number];

/**
 * The teams whose documents a token's bot reads too. Chosen teams bring a
 * warning: the bot may repeat what it reads wherever it answers.
 */
function TeamsField(props: {
  id: string;
  teams: TokenTeam[];
  chosen: TokenTeam[];
  value: string[];
  onChange: (value: string[]) => void;
  error?: string;
}) {
  const t = useT(messages);
  return (
    <Field data-invalid={props.error ? true : undefined}>
      <FieldLabel htmlFor={props.id}>{t("teams")}</FieldLabel>
      <OptionPicker
        id={props.id}
        multiple
        options={props.teams.map((team) => ({ value: team.id, label: team.name }))}
        labels={Object.fromEntries(props.chosen.map((team) => [team.id, team.name]))}
        value={props.value}
        onChange={props.onChange}
        placeholder={t("teamsPlaceholder")}
        searchPlaceholder={t("teamsSearch")}
        emptyText={t("teamsEmpty")}
        invalid={Boolean(props.error)}
      />
      <FieldDescription>{t("teamsHint")}</FieldDescription>
      {props.error ? <FieldError>{props.error}</FieldError> : null}
      {props.value.length > 0 ? (
        <Alert>
          <TriangleAlert />
          <AlertDescription>{t("teamsWarning")}</AlertDescription>
        </Alert>
      ) : null}
    </Field>
  );
}

/** The first error of a field, also of its items (`teamIds.0`). */
const fieldError = (fields: Record<string, string>, name: string) =>
  Object.entries(fields).find(([key]) => key === name || key.startsWith(`${name}.`))?.[1];

/** Name, expiry and teams of a new token; on success the secret, shown once. */
function CreateDialog(props: {
  open: boolean;
  teams: TokenTeam[];
  onClose: () => void;
  onCreated: (secret: string) => void;
}) {
  const t = useT(messages);
  const tc = useT(common);
  const id = useId();
  const create = useCreateServiceToken();
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState<Expiry>("90");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const fields = create.error instanceof ApiError ? (create.error.fields ?? {}) : {};
  const general =
    create.error && !(create.error instanceof ApiError && create.error.fields) ? create.error : null;
  const reset = () => {
    setName("");
    setExpiry("90");
    setTeamIds([]);
  };
  const close = () => {
    if (create.isPending) return;
    reset();
    create.reset();
    props.onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { name: name.trim(), expiresInDays: expiry === "never" ? null : Number(expiry), teamIds },
      {
        onSuccess: (created) => {
          reset();
          props.onCreated(created.secret);
        },
      },
    );
  };
  const labels: Record<Expiry, string> = {
    "30": t("days30"),
    "90": t("days90"),
    "365": t("days365"),
    never: t("never"),
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("createTitle")}</DialogTitle>
            <DialogDescription>{t("createDescription")}</DialogDescription>
          </DialogHeader>
          <Field data-invalid={fields.name ? true : undefined}>
            <FieldLabel htmlFor={`${id}-name`}>{t("name")}</FieldLabel>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={80}
              required
              aria-invalid={fields.name ? true : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            <FieldDescription>{t("nameHint")}</FieldDescription>
            {fields.name ? <FieldError>{fields.name}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-expiry`}>{t("expiry")}</FieldLabel>
            <NativeSelect
              id={`${id}-expiry`}
              wrapperClassName="w-full"
              value={expiry}
              onChange={(event) => setExpiry(event.target.value as Expiry)}
            >
              {EXPIRY.map((option) => (
                <NativeSelectOption key={option} value={option}>
                  {labels[option]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <TeamsField
            id={`${id}-teams`}
            teams={props.teams}
            chosen={[]}
            value={teamIds}
            onChange={setTeamIds}
            error={fieldError(fields, "teamIds")}
          />
          {general ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(general)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={close}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending || name.trim() === ""}>
              {create.isPending ? <Spinner /> : null}
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Changes the teams of a token. */
function TeamsDialog(props: { token: ServiceToken | null; teams: TokenTeam[]; onClose: () => void }) {
  const t = useT(messages);
  const tc = useT(common);
  const id = useId();
  const save = useServiceTokenTeams();
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  // A token opened again starts from its teams now.
  if (props.token && shown !== props.token.id) {
    setShown(props.token.id);
    setTeamIds(props.token.teams.map((team) => team.id));
    save.reset();
  }
  const fields = save.error instanceof ApiError ? (save.error.fields ?? {}) : {};
  const general = save.error && !(save.error instanceof ApiError && save.error.fields) ? save.error : null;
  const close = () => {
    if (save.isPending) return;
    setShown(null);
    props.onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!props.token) return;
    save.mutate(
      { id: props.token.id, teamIds },
      {
        onSuccess: () => {
          toast.success(t("teamsSaved"));
          setShown(null);
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open={props.token !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("teamsTitle", { name: props.token?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("teamsDescription")}</DialogDescription>
          </DialogHeader>
          <TeamsField
            id={`${id}-teams`}
            teams={props.teams}
            chosen={props.token?.teams ?? []}
            value={teamIds}
            onChange={setTeamIds}
            error={fieldError(fields, "teamIds")}
          />
          {general ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(general)}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={close}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : null}
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A new token's secret, once. Closing the dialog forgets it. */
function SecretDialog(props: { secret: string | null; onClose: () => void }) {
  const t = useT(messages);
  return (
    <Dialog open={props.secret !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("secretTitle")}</DialogTitle>
        </DialogHeader>
        <Alert>
          <TriangleAlert />
          <AlertDescription>{t("secretWarning")}</AlertDescription>
        </Alert>
        <Field>
          <FieldLabel htmlFor="service-token-secret">{t("secretLabel")}</FieldLabel>
          <SecretInput
            id="service-token-secret"
            readOnly
            copyable
            value={props.secret ?? ""}
            inputClassName="font-mono text-xs"
            onFocus={(event) => event.target.select()}
          />
        </Field>
        <DialogFooter>
          <Button type="button" onClick={props.onClose}>
            {t("done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TokenRow({
  token,
  onTeams,
  onRevoke,
}: {
  token: ServiceToken;
  onTeams: () => void;
  onRevoke: () => void;
}) {
  const t = useT(messages);
  const format = useFormatter();
  const expired = token.expiresAt !== null && new Date(token.expiresAt).getTime() <= Date.now();
  return (
    <TableRow>
      <TableCell className="align-top font-medium whitespace-normal">
        {token.name}
        <div className="text-muted-foreground text-xs font-normal">{format.dateTime(token.createdAt)}</div>
      </TableCell>
      <TableCell className="align-top font-mono text-xs">{token.prefix}</TableCell>
      <TableCell className="align-top break-all whitespace-normal">
        {token.createdBy ?? <span className="text-muted-foreground">{t("gone")}</span>}
      </TableCell>
      <TableCell className="align-top">
        {token.lastUsedAt ? (
          <span title={format.dateTime(token.lastUsedAt)}>{format.relative(token.lastUsedAt)}</span>
        ) : (
          <span className="text-muted-foreground">{t("notUsed")}</span>
        )}
      </TableCell>
      <TableCell className="align-top whitespace-normal">
        {token.teams.length === 0 ? (
          <span className="text-muted-foreground">{t("everyMember")}</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {token.teams.map((team) => (
              <Badge key={team.id} variant="secondary">
                {team.name}
              </Badge>
            ))}
          </div>
        )}
      </TableCell>
      <TableCell className="align-top">
        {token.expiresAt ? format.dateTime(token.expiresAt) : t("never")}
        {expired ? (
          <Badge variant="destructive" className="ml-2">
            {t("expired")}
          </Badge>
        ) : null}
      </TableCell>
      <TableCell className="text-right align-top">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t("changeTeamsLabel", { name: token.name })}
          onClick={onTeams}
        >
          {t("changeTeams")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t("revokeLabel", { name: token.name })}
          onClick={onRevoke}
        >
          {t("revoke")}
        </Button>
      </TableCell>
    </TableRow>
  );
}

/** Administration → Service tokens: tokens for bots (knowledge API), created and revoked by admins. */
export function ServiceTokensPage() {
  const t = useT(messages);
  const tokens = useServiceTokens();
  const revoke = useRevokeServiceToken();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ServiceToken | null>(null);
  const [changing, setChanging] = useState<ServiceToken | null>(null);
  const example = JSON.stringify({ query: t("exampleQuery"), limit: 6 });
  return (
    <Page>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <Button type="button" onClick={() => setCreating(true)}>
            <Plus />
            {t("newToken")}
          </Button>
        }
      />
      {tokens.isLoading ? (
        <LoadingState />
      ) : tokens.isError || !tokens.data ? (
        <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t("howTitle")}</h2>
              </CardTitle>
              <CardDescription>{t("how")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{t("address")}</span>
                <code className="bg-muted rounded px-2 py-1 font-mono break-all">
                  {tokens.data.searchUrl}
                </code>
                <CopyButton text={tokens.data.searchUrl} />
              </div>
              <pre className="bg-muted overflow-x-auto rounded p-3 font-mono text-xs">
                {`POST ${tokens.data.searchUrl}\nAuthorization: Bearer hub_svc_…\nContent-Type: application/json\n\n${example}`}
              </pre>
            </CardContent>
          </Card>
          {tokens.data.items.length === 0 ? (
            <EmptyState icon={<KeyRound />} title={t("empty")} description={t("emptyHint")} />
          ) : (
            <Card className="py-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("colName")}</TableHead>
                    <TableHead>{t("colToken")}</TableHead>
                    <TableHead>{t("colCreatedBy")}</TableHead>
                    <TableHead>{t("colLastUsed")}</TableHead>
                    <TableHead>{t("colReads")}</TableHead>
                    <TableHead>{t("colExpires")}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t("colActions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tokens.data.items.map((token) => (
                    <TokenRow
                      key={token.id}
                      token={token}
                      onTeams={() => setChanging(token)}
                      onRevoke={() => setRevoking(token)}
                    />
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </>
      )}
      <CreateDialog
        open={creating}
        teams={tokens.data?.teams ?? []}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          setSecret(created);
          toast.success(t("created"));
        }}
      />
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
      <TeamsDialog token={changing} teams={tokens.data?.teams ?? []} onClose={() => setChanging(null)} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("revokeTitle", { name: revoking?.name ?? "" })}
        description={t("revokeText")}
        confirmLabel={t("revoke")}
        destructive
        onConfirm={() =>
          revoking &&
          revoke.mutateAsync(revoking.id).then(
            () => toast.success(t("revoked")),
            (error: unknown) => {
              toast.error(errorMessage(error));
              throw error;
            },
          )
        }
      />
    </Page>
  );
}
