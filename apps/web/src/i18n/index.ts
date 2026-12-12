/**
 * Texts in English and German. Each module keeps its own catalog next to its
 * code, with every English key in German too (checked by TypeScript):
 *
 *   export const messages = defineMessages({
 *     en: { title: "People", count: "{count} people", count_one: "1 person" },
 *     de: { title: "Personen", count: "{count} Personen", count_one: "1 Person" },
 *   });
 *   const t = useT(messages);  t("count", { count: 3 })
 *
 * The language is the signed-in person's (My settings); before sign-in, the
 * browser's. `<UIProvider>` in the app layout and the sign-in page sets it.
 * When `count` is 1, a key `<key>_one` wins if the catalog has one.
 */
export {
  defineMessages,
  interpolate,
  LOCALES,
  translate,
  UIProvider,
  useLocale,
  useT,
  type Catalog,
  type Locale,
  type Messages,
} from "@meldgrove/ui/i18n";
import type { Locale } from "@meldgrove/ui/i18n";

/** The language tag for dates and numbers. */
export const INTL_LOCALE: Record<Locale, string> = { en: "en-GB", de: "de-DE" };

/** The browser's language when it is one the app speaks, else English. */
export function browserLocale(languages: readonly string[] = navigator.languages): Locale {
  for (const language of languages) {
    const base = language.toLowerCase().split("-")[0];
    if (base === "de" || base === "en") return base;
  }
  return "en";
}

/** The browser's time zone, e.g. Europe/Berlin; null when it gives none. */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}
