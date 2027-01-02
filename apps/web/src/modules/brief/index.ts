import type { WebModule } from "@/app/modules";
import { lazyComponent } from "@/lib/lazy";

const BriefCard = lazyComponent(() => import("./brief-card"), "BriefCard");
const BriefSettingsCard = lazyComponent(() => import("./brief-settings-card"), "BriefSettingsCard");

/** A short summary of each person's day by the installation's AI model. */
export const briefModule: WebModule = {
  id: "brief",
  name: { en: "Morning brief", de: "Morgenüberblick" },
  description: {
    en: "AI summarises the day on the overview. Each person chooses their sources.",
    de: "Die KI fasst den Tag auf der Übersicht zusammen. Jede Person wählt ihre Quellen.",
  },
  overview: [{ id: "brief", place: "top", Component: BriefCard }],
  settings: [{ id: "brief", Component: BriefSettingsCard }],
};
