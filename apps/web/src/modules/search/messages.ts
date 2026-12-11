import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "Search",
    description: "Everything in the Hub's index: Logbook entries, Handbook pages, projects and tasks.",
    search: "Search the Hub",
    count: "{count} results",
    count_one: "1 result",
    semantic: "Also by meaning",
    start: "What are you looking for?",
    startHint: "Search by words, a reference like LB-12, or a question.",
    empty: "Nothing matches “{q}”",
    emptyHint: "Try other words.",
  },
  de: {
    title: "Suche",
    description:
      "Alles im Index des Hubs: Einträge des Logbuchs, Seiten des Handbuchs, Projekte und Aufgaben.",
    search: "Im Hub suchen",
    count: "{count} Ergebnisse",
    count_one: "1 Ergebnis",
    semantic: "Auch nach Bedeutung",
    start: "Wonach suchst du?",
    startHint: "Suche nach Wörtern, einer Referenz wie LB-12 oder einer Frage.",
    empty: "Nichts passt zu „{q}“",
    emptyHint: "Versuch andere Wörter.",
  },
});
