import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "People",
    description: "Everyone with access to the Hub, with their teams.",
    search: "Search by name or email",
    team: "Team",
    allTeams: "All teams",
    count: "{count} people",
    count_one: "1 person",
    empty: "No people yet",
    emptyHint: "People appear here once they're in the Hub's group or have signed in.",
    emptySearch: "No one matches “{q}”",
    emptyTeam: "No one in this team",
    email: "Email {name}",
  },
  de: {
    title: "Personen",
    description: "Alle mit Zugriff auf den Hub, mit ihren Teams.",
    search: "Nach Name oder E-Mail suchen",
    team: "Team",
    allTeams: "Alle Teams",
    count: "{count} Personen",
    count_one: "1 Person",
    empty: "Noch keine Personen",
    emptyHint: "Personen erscheinen hier, sobald sie in der Gruppe des Hubs sind oder sich angemeldet haben.",
    emptySearch: "Niemand passt zu „{q}“",
    emptyTeam: "Niemand in diesem Team",
    email: "E-Mail an {name}",
  },
});
