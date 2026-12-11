import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "Search",
    description:
      "Everything in the Hub's index: Logbook entries, IT knowledge base pages, projects and tasks.",
    search: "Search the Hub",
    count: "{count} results",
    count_one: "1 result",
    semantic: "Also by meaning",
    start: "What are you looking for?",
    startHint: "Search by words, a reference like LB-12, or a question.",
    empty: "Nothing matches “{q}”",
    emptyHint: "Try other words, or search people by name.",
    people: "Search people for “{q}”",
  },
  de: {
    title: "Suche",
    description:
      "Alles im Index des Hubs: Einträge des Logbuchs, Seiten der IT-Wissensdatenbank, Projekte und Aufgaben.",
    search: "Im Hub suchen",
    count: "{count} Ergebnisse",
    count_one: "1 Ergebnis",
    semantic: "Auch nach Bedeutung",
    start: "Wonach suchst du?",
    startHint: "Suche nach Wörtern, einer Referenz wie LB-12 oder einer Frage.",
    empty: "Nichts passt zu „{q}“",
    emptyHint: "Versuch andere Wörter oder suche Personen nach Namen.",
    people: "Personen suchen: „{q}“",
  },
});
