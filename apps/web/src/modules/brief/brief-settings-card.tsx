import { useId, useMemo } from "react";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { BRIEF_SOURCES, type BriefPreferencesUpdate, type BriefSettings } from "@hub/shared/api/brief";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Field, FieldDescription, FieldLabel } from "@meldgrove/ui/field";
import { Label } from "@meldgrove/ui/label";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { Skeleton } from "@meldgrove/ui/skeleton";
import { ErrorState } from "@meldgrove/ui/states";
import { Switch } from "@meldgrove/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@meldgrove/ui/toggle-group";
import { INTL_LOCALE, useLocale, useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useTimeZone } from "@/hooks/use-me";
import { errorMessage } from "@/lib/api";
import { useBriefSettings, useSaveBriefSettings } from "./api";
import { messages } from "./messages";

/** Quarter hours from 04:00 to 12:00, and the saved time if it is outside. */
export function briefTimes(current: string): string[] {
  const times: string[] = [];
  for (let minutes = 4 * 60; minutes <= 12 * 60; minutes += 15) {
    times.push(
      `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
    );
  }
  if (!times.includes(current)) times.push(current);
  return times.sort();
}

/** Monday to Sunday, short, in the person's language. */
function useWeekdays() {
  const locale = useLocale();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(INTL_LOCALE[locale], { weekday: "short", timeZone: "UTC" });
    // 7 December 2026 is a Monday.
    return [1, 2, 3, 4, 5, 6, 7].map((day) => ({
      day,
      label: format.format(new Date(Date.UTC(2026, 11, 6 + day))),
    }));
  }, [locale]);
}

function Sources({
  settings,
  saving,
  update,
}: {
  settings: BriefSettings;
  saving: boolean;
  update: (change: Partial<BriefPreferencesUpdate>) => void;
}) {
  const t = useT(messages);
  const id = useId();
  const sources = settings.preferences.sources ?? BRIEF_SOURCES;
  return (
    <fieldset className="min-w-0 border-t pt-2">
      <legend className="pr-3 text-sm font-medium">{t("sources")}</legend>
      <ul className="divide-y">
        {BRIEF_SOURCES.map((source) => {
          const checked = sources.includes(source);
          const state = settings.sourceStates[source];
          const input = `${id}-${source}`;
          return (
            <li key={source} className="grid gap-3 py-3">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 break-words">
                  <Label htmlFor={input}>{t(source)}</Label>
                  <div id={`${input}-hint`} className="text-muted-foreground mt-1 text-sm">
                    {t(source === "gmail" && !checked ? "gmailOff" : `${source}Hint`)}
                    {checked && state !== "ok" ? (
                      <p className="text-foreground mt-1 flex items-center gap-1.5 font-medium">
                        <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                        {t(state)}
                      </p>
                    ) : null}
                  </div>
                </div>
                <Switch
                  id={input}
                  aria-describedby={`${input}-hint`}
                  checked={checked}
                  aria-disabled={saving}
                  onCheckedChange={(on) =>
                    update({ sources: on ? [...sources, source] : sources.filter((s) => s !== source) })
                  }
                />
              </div>
              {source === "gmail" && checked ? (
                <div className="flex items-center justify-between gap-4 border-l-2 pl-4">
                  <div>
                    <Label className="leading-snug" htmlFor={`${id}-previews`}>
                      {t("emailPreviews")}
                    </Label>
                    <p className="text-muted-foreground mt-1 text-sm" id={`${id}-preview-hint`}>
                      {t("emailPreviewsHint")}
                    </p>
                  </div>
                  <Switch
                    id={`${id}-previews`}
                    aria-describedby={`${id}-preview-hint`}
                    checked={settings.preferences.emailPreviews}
                    aria-disabled={saving}
                    onCheckedChange={(emailPreviews) => update({ emailPreviews })}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {sources.length === 0 ? (
        <p role="status" className="text-sm">
          {t("noSources")}
        </p>
      ) : null}
      {settings.needsSetup ? (
        <div className="grid justify-items-start gap-2 text-sm">
          <p>{t("setup")}</p>
          <Button type="button" disabled={saving} onClick={() => update({ sources: [...sources] })}>
            {t("confirm")}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}

/** My settings: the schedule and what reaches the model. */
export function BriefSettingsCard() {
  const t = useT(messages);
  const tc = useT(common);
  const id = useId();
  const zone = useTimeZone() ?? "UTC";
  const weekdays = useWeekdays();
  const query = useBriefSettings();
  const save = useSaveBriefSettings();
  const saved = query.data?.preferences;
  const preferences = saved && save.isPending ? { ...saved, ...save.variables } : saved;

  const update = (change: Partial<BriefPreferencesUpdate>) => {
    if (!preferences || save.isPending) return;
    const { enabled, time, days } = preferences;
    save.mutate(
      { enabled, time, days, ...change },
      {
        onSuccess: () => toast.success(tc("saved")),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  let content;
  if (query.isPending) content = <Skeleton className="h-24" aria-hidden />;
  else if (query.isError || !query.data || !preferences)
    content = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  else if (!query.data.available) content = <p className="text-muted-foreground">{t("notAvailable")}</p>;
  else
    content = (
      <div className="grid gap-6">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor={`${id}-enabled`} className="font-normal">
            {t("enabled")}
          </Label>
          <Switch
            id={`${id}-enabled`}
            checked={preferences.enabled}
            disabled={save.isPending}
            onCheckedChange={(enabled) => update({ enabled })}
          />
        </div>
        {preferences.enabled ? (
          <>
            <div className="grid gap-6 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <Field>
                <FieldLabel htmlFor={`${id}-time`}>{t("time")}</FieldLabel>
                <NativeSelect
                  id={`${id}-time`}
                  wrapperClassName="w-full"
                  value={preferences.time}
                  disabled={save.isPending}
                  onChange={(event) => update({ time: event.target.value })}
                >
                  {briefTimes(preferences.time).map((time) => (
                    <NativeSelectOption key={time} value={time}>
                      {time}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel id={`${id}-days`}>{t("days")}</FieldLabel>
                <ToggleGroup
                  type="multiple"
                  variant="outline"
                  aria-labelledby={`${id}-days`}
                  spacing={1}
                  className="flex-wrap"
                  value={preferences.days.map(String)}
                  disabled={save.isPending}
                  onValueChange={(values) => {
                    // At least one day: to stop the brief, turn it off.
                    if (values.length > 0) update({ days: values.map(Number) });
                  }}
                >
                  {weekdays.map(({ day, label }) => (
                    <ToggleGroupItem key={day} value={String(day)} className="min-w-10 px-2">
                      {label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              <FieldDescription className="sm:col-span-2">{t("timeHint", { zone })}</FieldDescription>
            </div>
            <Sources settings={{ ...query.data, preferences }} saving={save.isPending} update={update} />
          </>
        ) : null}
      </div>
    );

  return (
    <Card id="brief" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>
          <h2>{t("settingsTitle")}</h2>
        </CardTitle>
        <CardDescription>{t("settingsHint")}</CardDescription>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
}
