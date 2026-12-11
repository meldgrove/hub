import type { WebModule } from "@/app/modules";
import { BriefCard } from "./brief-card";
import { BriefSettingsCard } from "./brief-settings-card";

/** A short summary of each person's day by the installation's AI model. */
export const briefModule: WebModule = {
  id: "brief",
  name: { en: "Morning brief", de: "Morgenüberblick" },
  description: {
    en: "A short summary of each person's day at the top of the overview, written by the AI model. Needs connected accounts.",
    de: "Eine kurze Zusammenfassung des Tages oben auf der Übersicht, geschrieben vom KI-Modell. Braucht verbundene Konten.",
  },
  overview: [{ id: "brief", place: "top", Component: BriefCard }],
  settings: [{ id: "brief", Component: BriefSettingsCard }],
};
