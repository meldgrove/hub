import { useId, useMemo } from "react";
import { Info } from "lucide-react";
import { toast } from "sonner";
import type { Me, MeUpdate } from "@hub/shared/api/users";
import { LOCALES, type Locale } from "@hub/shared/locale";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Field, FieldDescription, FieldLabel } from "@meldgrove/ui/field";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { AboutCard, KeyboardShortcutsCard } from "@meldgrove/ui/settings-cards";
import { useMe } from "@/hooks/use-me";
import { browserTimeZone, useT } from "@/i18n";
import { common } from "@/i18n/common";
import { errorMessage } from "@/lib/api";
import { useRoleLabel } from "@/lib/labels";
import { REPOSITORY_URL } from "@/lib/repository";
import { Appearance } from "./appearance";
import { useModules } from "@/app/modules";
import { useUpdateMe } from "@/hooks/use-update-me";
import { timeZones } from "@/lib/time-zones";
import { LANGUAGE_NAMES, messages } from "./messages";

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
          <span>{t(me.nativeAccountUrl ? "nativeAccountHint" : "accountHint")}</span>
        </p>
        {me.nativeAccountUrl ? (
          <Button className="justify-self-start" variant="outline" size="sm" asChild>
            <a href={me.nativeAccountUrl} target="_blank" rel="noopener noreferrer">
              {t("editAccount")}
            </a>
          </Button>
        ) : null}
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
  const settings = useModules().flatMap((module) => module.settings ?? []);
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("title")} description={t("description")} />
      <AccountCard me={me} />
      <RegionCard me={me} />
      {settings.map(({ id, Component }) => (
        <Component key={id} />
      ))}
      <Appearance />
      <KeyboardShortcutsCard />
      {/* The software's name, also when an installation renames the app. */}
      <AboutCard appName="Hub" repositoryUrl={REPOSITORY_URL} />
    </Page>
  );
}
