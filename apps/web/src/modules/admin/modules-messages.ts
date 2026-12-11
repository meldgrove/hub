import { defineMessages } from "@/i18n";

export const modulesMessages = defineMessages({
  en: {
    title: "Modules",
    description:
      "Turn off the parts of the Hub your organisation does not use. A module that is off disappears for everyone and its scheduled work stops. Its data stays: turned on again, everything is back.",
    on: "On",
    off: "Off",
    needs: "Off while {modules} is off.",
    turnOff: "Turn off {name}?",
    turnOffText: "It disappears for everyone. Its data stays and is back when you turn it on again.",
    turnOffConfirm: "Turn off",
    turnedOn: "{name} is on",
    turnedOff: "{name} is off",
  },
  de: {
    title: "Module",
    description:
      "Schalte die Teile des Hubs aus, die deine Organisation nicht nutzt. Ein ausgeschaltetes Modul verschwindet für alle, und seine geplanten Aufgaben ruhen. Seine Daten bleiben: Wieder eingeschaltet, ist alles wieder da.",
    on: "An",
    off: "Aus",
    needs: "Aus, solange {modules} aus ist.",
    turnOff: "{name} ausschalten?",
    turnOffText:
      "Es verschwindet für alle. Seine Daten bleiben und sind wieder da, wenn du es wieder einschaltest.",
    turnOffConfirm: "Ausschalten",
    turnedOn: "{name} ist an",
    turnedOff: "{name} ist aus",
  },
});
