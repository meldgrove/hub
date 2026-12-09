import { defineMessages } from "./index";

/** Words used across modules: buttons, states, generic messages. */
export const common = defineMessages({
  en: {
    save: "Save",
    cancel: "Cancel",
    close: "Close",
    back: "Back",
    loading: "Loading…",
    retry: "Retry",
    saved: "Saved",
    error: "Something went wrong",
    notFound: "Not found",
    notFoundText: "This page doesn't exist, or you don't have access to it.",
    page: "Page {page} of {pages}",
    total: "{count} entries",
    total_one: "1 entry",
  },
  de: {
    save: "Speichern",
    cancel: "Abbrechen",
    close: "Schließen",
    back: "Zurück",
    loading: "Wird geladen…",
    retry: "Erneut versuchen",
    saved: "Gespeichert",
    error: "Etwas ist schiefgelaufen",
    notFound: "Nicht gefunden",
    notFoundText: "Diese Seite gibt es nicht, oder du hast keinen Zugriff darauf.",
    page: "Seite {page} von {pages}",
    total: "{count} Einträge",
    total_one: "1 Eintrag",
  },
});
