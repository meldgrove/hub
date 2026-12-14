import { useMemo } from "react";
import { INTL_LOCALE, useLocale, type Locale } from "@/i18n";
import { useTimeZone } from "@/hooks/use-me";

/** Calendar date (YYYY-MM-DD) in the person's time zone. */
export function dayInZone(timeZone: string | undefined, date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

/**
 * Dates, times and numbers in the person's language and time zone (My
 * settings). Without a time zone, the browser's.
 */
export function createFormatter(locale: Locale, timeZone?: string, now: () => number = Date.now) {
  const tag = INTL_LOCALE[locale];
  const zone = timeZone ? { timeZone } : {};
  const dateTime = new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short", ...zone });
  const time = new Intl.DateTimeFormat(tag, { timeStyle: "short", ...zone });
  const day = new Intl.DateTimeFormat(tag, { weekday: "long", day: "numeric", month: "long", ...zone });
  const dateOnly = new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeZone: "UTC" });
  const dateDay = new Intl.DateTimeFormat(tag, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const number = new Intl.NumberFormat(tag);
  const relative = new Intl.RelativeTimeFormat(tag, { numeric: "auto" });
  return {
    dateTime: (iso: string) => dateTime.format(new Date(iso)),
    /** 09:30 */
    time: (iso: string) => time.format(new Date(iso)),
    /** Wednesday 9 December */
    day: (iso: string) => day.format(new Date(iso)),
    number: (value: number) => number.format(value),
    /** A calendar date (YYYY-MM-DD), the same everywhere. */
    date: (value: string) => dateOnly.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)),
    /** A calendar date (YYYY-MM-DD) with its weekday: Wednesday 9 December. */
    dateDay: (value: string) => dateDay.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)),
    /** "3 minutes ago", "yesterday". */
    relative: (iso: string) => {
      const seconds = Math.round((new Date(iso).getTime() - now()) / 1000);
      for (const [unit, size] of UNITS) {
        if (Math.abs(seconds) >= size || unit === "second") {
          return relative.format(Math.round(seconds / size), unit);
        }
      }
      return relative.format(0, "second");
    },
  };
}

export type Formatter = ReturnType<typeof createFormatter>;

export function useFormatter(): Formatter {
  const locale = useLocale();
  const timeZone = useTimeZone();
  return useMemo(() => createFormatter(locale, timeZone), [locale, timeZone]);
}
