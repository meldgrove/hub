import { useId, useMemo } from "react";
import { toast } from "sonner";
import type { BriefPreferences } from "@hub/shared/api/brief";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { Field, FieldDescription, FieldLabel } from "@/ui/components/field";
import { Label } from "@/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { Skeleton } from "@/ui/components/skeleton";
import { ErrorState } from "@/ui/components/states";
import { Switch } from "@/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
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

/** My settings: when the morning brief is written. */
export function BriefSettingsCard() {
  const t = useT(messages);
  const tc = useT(common);
  const id = useId();
  const zone = useTimeZone() ?? "UTC";
  const weekdays = useWeekdays();
  const query = useBriefSettings();
  const save = useSaveBriefSettings();
  const saved = query.data?.preferences;
  const preferences = save.isPending ? save.variables : saved;

  const update = (change: Partial<BriefPreferences>) => {
    if (!preferences) return;
    save.mutate(
      { ...preferences, ...change },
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
          <div className="grid gap-6 sm:grid-cols-[10rem_1fr]">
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
                className="flex-wrap"
                value={preferences.days.map(String)}
                disabled={save.isPending}
                onValueChange={(values) => {
                  // At least one day: to stop the brief, turn it off.
                  if (values.length > 0) update({ days: values.map(Number) });
                }}
              >
                {weekdays.map(({ day, label }) => (
                  <ToggleGroupItem key={day} value={String(day)} className="min-w-11">
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <FieldDescription className="sm:col-span-2">{t("timeHint", { zone })}</FieldDescription>
          </div>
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
