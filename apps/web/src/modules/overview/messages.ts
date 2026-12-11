import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "Overview",
    greetingMorning: "Good morning, {name}",
    greetingDay: "Hello, {name}",
    greetingEvening: "Good evening, {name}",
    empty: "Nothing here yet",
    emptyText:
      "The modules that show your day are turned off. Admins turn them on under Administration → Modules.",
  },
  de: {
    title: "Übersicht",
    greetingMorning: "Guten Morgen, {name}",
    greetingDay: "Hallo, {name}",
    greetingEvening: "Guten Abend, {name}",
    empty: "Hier ist noch nichts",
    emptyText:
      "Die Module, die deinen Tag zeigen, sind ausgeschaltet. Admins schalten sie unter Verwaltung → Module ein.",
  },
});
