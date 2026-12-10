import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "My settings",
    description: "Your account, language, time zone and connected accounts.",
    account: "Account",
    accountHint:
      "Your name, email, role and teams come from your organization's sign-in. Ask your IT team to change them.",
    name: "Name",
    email: "Email",
    role: "Role",
    teams: "Teams",
    noTeams: "None",
    region: "Language and time zone",
    regionHint: "The Hub's texts, and the times of your meetings and briefs.",
    language: "Language",
    timeZone: "Time zone",
    browserTimeZone: "Your browser is set to {zone}.",
    useBrowser: "Use {zone}",
  },
  de: {
    title: "Meine Einstellungen",
    description: "Dein Konto, deine Sprache, deine Zeitzone und verbundene Konten.",
    account: "Konto",
    accountHint:
      "Name, E-Mail, Rolle und Teams kommen aus der Anmeldung deiner Organisation. Dein IT-Team kann sie ändern.",
    name: "Name",
    email: "E-Mail",
    role: "Rolle",
    teams: "Teams",
    noTeams: "Keine",
    region: "Sprache und Zeitzone",
    regionHint: "Die Texte des Hubs und die Zeiten deiner Termine und Briefings.",
    language: "Sprache",
    timeZone: "Zeitzone",
    browserTimeZone: "Dein Browser ist auf {zone} eingestellt.",
    useBrowser: "{zone} verwenden",
  },
});

/** Each language in its own words. */
export const LANGUAGE_NAMES = { en: "English", de: "Deutsch" } as const;
