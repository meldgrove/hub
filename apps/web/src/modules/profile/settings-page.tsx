import { useId, useMemo } from "react";
import { Info } from "lucide-react";
import { toast } from "sonner";
import type { Me, MeUpdate } from "@hub/shared/api/users";
import { LOCALES, type Locale } from "@hub/shared/locale";
import { Page, PageHeader } from "@/ui/components/page";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { Field, FieldDescription, FieldLabel } from "@/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { AboutCard, AppearanceCard, KeyboardShortcutsCard } from "@/ui/components/settings-cards";
import { useMe } from "@/hooks/use-me";
import { browserTimeZone, useT } from "@/i18n";
import { common } from "@/i18n/common";
import { errorMessage } from "@/lib/api";
import { useRoleLabel } from "@/lib/labels";
import { REPOSITORY_URL } from "@/lib/repository";
import { useTheme } from "@/lib/theme";
import { BriefSettingsCard } from "@/modules/brief/brief-settings-card";
import { ConnectionsCard } from "@/modules/connections/connections-card";
import { useUpdateMe } from "./api";
import { LANGUAGE_NAMES, messages } from "./messages";

/** Every time zone the browser knows, with the person's own one even if it does not. */
export function timeZones(current: string | null): string[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  // Intl lists UTC under no name of its own in some browsers.
  const all = new Set([...zones, "UTC"]);
  if (current) all.add(current);
  return [...all].sort((a, b) => a.localeCompare(b));
}

function AccountCard({ me }: { me: Me }) {
  const t = useT(messages);
  const roleLabel = useRoleLabel();
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("account")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          <dt className="text-muted-foreground">{t("name")}</dt>
          <dd className="min-w-0 break-words">{me.name}</dd>
          <dt className="text-muted-foreground">{t("email")}</dt>
          <dd className="min-w-0 break-all">{me.email}</dd>
          <dt className="text-muted-foreground">{t("role")}</dt>
          <dd>{roleLabel(me.role)}</dd>
          <dt className="text-muted-foreground">{t("teams")}</dt>
          <dd className="min-w-0 break-words">
            {me.teams.length > 0 ? me.teams.map((team) => team.name).join(", ") : t("noTeams")}
          </dd>
        </dl>
        <p className="text-muted-foreground flex gap-2">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t("accountHint")}</span>
        </p>
      </CardContent>
    </Card>
  );
}

function RegionCard({ me }: { me: Me }) {
  const t = useT(messages);
  const tc = useT(common);
  const id = useId();
  const update = useUpdateMe();
  const browser = browserTimeZone();
  const zones = useMemo(() => timeZones(me.timeZone), [me.timeZone]);
  const pending = update.isPending ? update.variables : undefined;
  const locale = pending?.locale ?? me.locale;
  const timeZone = pending?.timeZone ?? me.timeZone ?? "";

  const save = (input: MeUpdate) =>
    update.mutate(input, {
      onSuccess: () => toast.success(tc("saved")),
      onError: (error) => toast.error(errorMessage(error)),
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("region")}</h2>
        </CardTitle>
        <CardDescription>{t("regionHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-language`}>{t("language")}</FieldLabel>
          <NativeSelect
            id={`${id}-language`}
            wrapperClassName="w-full"
            value={locale}
            disabled={update.isPending}
            onChange={(event) => {
              const next = event.target.value as Locale;
              if (next !== me.locale) save({ locale: next });
            }}
          >
            {LOCALES.map((option) => (
              <NativeSelectOption key={option} value={option} lang={option}>
                {LANGUAGE_NAMES[option]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-zone`}>{t("timeZone")}</FieldLabel>
          <NativeSelect
            id={`${id}-zone`}
            wrapperClassName="w-full"
            value={timeZone}
            disabled={update.isPending}
            onChange={(event) => {
              const next = event.target.value;
              if (next && next !== me.timeZone) save({ timeZone: next });
            }}
          >
            {timeZone === "" ? <NativeSelectOption value="">—</NativeSelectOption> : null}
            {zones.map((zone) => (
              <NativeSelectOption key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {browser && browser !== timeZone ? (
            <FieldDescription className="flex flex-wrap items-center gap-x-2">
              <span>{t("browserTimeZone", { zone: browser.replaceAll("_", " ") })}</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0"
                disabled={update.isPending}
                onClick={() => save({ timeZone: browser })}
              >
                {t("useBrowser", { zone: browser.replaceAll("_", " ") })}
              </Button>
            </FieldDescription>
          ) : null}
        </Field>
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const t = useT(messages);
  const me = useMe();
  const { theme, setTheme } = useTheme();
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={t("description")} />
      <AccountCard me={me} />
      <RegionCard me={me} />
      <ConnectionsCard />
      <BriefSettingsCard />
      <AppearanceCard value={theme} onChange={setTheme} />
      <KeyboardShortcutsCard />
      {/* The software's name, also when an installation renames the app. */}
      <AboutCard appName="Hub" repositoryUrl={REPOSITORY_URL} />
    </Page>
  );
}
