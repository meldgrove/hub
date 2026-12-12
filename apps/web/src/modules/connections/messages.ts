import { defineMessages } from "@/i18n";

export const messages = defineMessages({
  en: {
    title: "Connected accounts",
    description: "The Hub reads from your own accounts. It keeps no emails, meetings, tasks or CRM results.",
    google: "Google",
    googleHint: "Today's meetings from your calendar and important emails from Gmail.",
    notion: "Notion",
    notionHint: "Your open tasks from the task databases you share with the Hub.",
    connect: "Connect",
    reconnect: "Connect again",
    disconnect: "Disconnect",
    connectedAs: "Connected: {account}",
    notConnected: "Not connected",
    needsReconnect: "{account} no longer allows access. Connect again.",
    notAvailable: "Not set up on this Hub. Ask your IT team.",
    missing: "Not allowed: {permissions}. Connect again and allow it.",
    permission_calendar: "calendar",
    permission_email: "Gmail",
    disconnectTitle: "Disconnect {provider}?",
    disconnectText:
      "Your overview stops showing what comes from {provider}. You can connect again at any time.",
    disconnected: "{provider} disconnected",
    connected: "{provider} connected",
    cancelled: "{provider} was not connected.",
    failed: "{provider} could not be connected. Try again.",
    notionShareHint:
      "In Notion, pick the pages that contain your task databases. The Hub finds the databases of the type Tasks.",
  },
  de: {
    title: "Verbundene Konten",
    description:
      "Der Hub liest aus deinen eigenen Konten. Er speichert keine E-Mails, Termine, Aufgaben oder CRM-Treffer.",
    google: "Google",
    googleHint: "Heutige Termine aus deinem Kalender und wichtige E-Mails aus Gmail.",
    notion: "Notion",
    notionHint: "Deine offenen Aufgaben aus den Aufgaben-Datenbanken, die du mit dem Hub teilst.",
    connect: "Verbinden",
    reconnect: "Neu verbinden",
    disconnect: "Trennen",
    connectedAs: "Verbunden: {account}",
    notConnected: "Nicht verbunden",
    needsReconnect: "{account} erlaubt keinen Zugriff mehr. Verbinde es neu.",
    notAvailable: "Auf diesem Hub nicht eingerichtet. Frag dein IT-Team.",
    missing: "Nicht erlaubt: {permissions}. Verbinde neu und erlaube es.",
    permission_calendar: "Kalender",
    permission_email: "Gmail",
    disconnectTitle: "{provider} trennen?",
    disconnectText:
      "Deine Übersicht zeigt dann nichts mehr aus {provider}. Du kannst jederzeit neu verbinden.",
    disconnected: "{provider} getrennt",
    connected: "{provider} verbunden",
    cancelled: "{provider} wurde nicht verbunden.",
    failed: "{provider} konnte nicht verbunden werden. Versuch es noch einmal.",
    notionShareHint:
      "Wähle in Notion die Seiten mit deinen Aufgaben-Datenbanken aus. Der Hub findet die Datenbanken vom Typ Aufgaben.",
  },
});
