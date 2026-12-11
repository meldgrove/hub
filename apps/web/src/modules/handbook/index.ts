import type { WebModule } from "@/app/modules";

/**
 * The Handbook: spaces of pages for everyone or for teams. Its pages in the
 * web app come next; until then search and AI apps find its pages.
 */
export const handbookModule: WebModule = {
  id: "handbook",
  name: { en: "Handbook", de: "Handbuch" },
  description: {
    en: "Spaces of pages for everyone or for teams. Editors change them; others and AI apps suggest changes for review.",
    de: "Bereiche mit Seiten für alle oder für Teams. Redakteure ändern sie, alle anderen und KI-Apps schlagen Änderungen zur Prüfung vor.",
  },
};
