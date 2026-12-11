import type { AgendaItem } from "@hub/shared/api/agenda";
import { defineMessages, useT } from "@/i18n";

const messages = defineMessages({
  en: { review: "Review: {title}" },
  de: { review: "Prüfen: {title}" },
});

/** A change set's first line in the agenda (kept out of the lazy Handbook code: the overview shows it). */
export function ReviewTitle({ item }: { item: AgendaItem }) {
  const t = useT(messages);
  return <>{t("review", { title: item.title })}</>;
}
