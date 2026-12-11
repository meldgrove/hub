import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "Your morning brief",
    hintReady: "Written {time} by AI from your meetings, emails, tasks and new decisions. AI can be wrong.",
    hintOther:
      "A short summary of your day, written by AI from your meetings, emails, tasks and new decisions.",
    scheduled: "Your brief comes at {time}.",
    soon: "Your brief comes in the next few minutes.",
    notToday: "No brief is planned for today.",
    writeNow: "Write it now",
    writeAgain: "Write again",
    writing: "Writing your brief…",
    failed: "Your brief could not be written",
    failedText: "The AI model did not answer. Try again in a moment.",
    tryAgain: "Try again",
    nothing: "Nothing needs you this morning",
    nothingText: "No meetings, important emails, open tasks or new decisions for today.",
    unreadGoogle: "Your Google account could not be read: the brief leaves out meetings and emails.",
    unreadNotion: "Your Notion account could not be read: the brief leaves out tasks.",
    manage: "Brief settings",
    open: "Open",
    // My settings
    settingsTitle: "Morning brief",
    settingsHint:
      "A short summary of your day at the top of the overview, written by AI. It sees the sender, subject and preview of your unread emails and picks the important ones for the overview, never whole emails, the titles and times of meetings and tasks, and new decisions from the Logbook.",
    notAvailable: "No AI model is set up for this Hub. Your IT team can set one up.",
    enabled: "Write my morning brief",
    time: "Time",
    days: "Days",
    timeHint: "In your time zone ({zone}). The brief is written from this time on.",
  },
  de: {
    title: "Dein Morgenüberblick",
    hintReady:
      "Von KI geschrieben ({time}) aus deinen Terminen, E-Mails, Aufgaben und neuen Entscheidungen. KI kann sich irren.",
    hintOther:
      "Eine kurze Zusammenfassung deines Tages, von KI geschrieben aus deinen Terminen, E-Mails, Aufgaben und neuen Entscheidungen.",
    scheduled: "Dein Überblick kommt um {time}.",
    soon: "Dein Überblick kommt in den nächsten Minuten.",
    notToday: "Für heute ist kein Überblick geplant.",
    writeNow: "Jetzt schreiben",
    writeAgain: "Neu schreiben",
    writing: "Dein Überblick wird geschrieben …",
    failed: "Dein Überblick konnte nicht geschrieben werden",
    failedText: "Das KI-Modell hat nicht geantwortet. Versuch es gleich noch einmal.",
    tryAgain: "Noch einmal versuchen",
    nothing: "Heute Morgen wartet nichts auf dich",
    nothingText: "Keine Termine, wichtigen E-Mails, offenen Aufgaben oder neuen Entscheidungen für heute.",
    unreadGoogle: "Dein Google-Konto konnte nicht gelesen werden: Termine und E-Mails fehlen im Überblick.",
    unreadNotion: "Dein Notion-Konto konnte nicht gelesen werden: Aufgaben fehlen im Überblick.",
    manage: "Einstellungen",
    open: "Öffnen",
    settingsTitle: "Morgenüberblick",
    settingsHint:
      "Eine kurze Zusammenfassung deines Tages oben in der Übersicht, von KI geschrieben. Sie sieht Absender, Betreff und Vorschau deiner ungelesenen E-Mails und wählt die wichtigen für die Übersicht aus, nie ganze E-Mails, Titel und Zeiten von Terminen und Aufgaben und neue Entscheidungen aus dem Logbuch.",
    notAvailable: "Für diesen Hub ist kein KI-Modell eingerichtet. Dein IT-Team kann eins einrichten.",
    enabled: "Morgenüberblick schreiben",
    time: "Uhrzeit",
    days: "Tage",
    timeHint: "In deiner Zeitzone ({zone}). Der Überblick wird ab dieser Uhrzeit geschrieben.",
  },
});
