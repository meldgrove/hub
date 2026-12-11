import type { WebModule } from "@/app/modules";

/**
 * The IT knowledge base: pages its site sends to the Hub, found by search
 * and AI apps. No pages of its own: results open the page on the site.
 */
export const itkbModule: WebModule = {
  id: "itkb",
  name: { en: "IT knowledge base", de: "IT-Wissensdatenbank" },
  description: {
    en: "Pages of the IT knowledge base in search and for AI apps and bots. Its site sends them to the Hub.",
    de: "Seiten der IT-Wissensdatenbank in der Suche und für KI-Apps und Bots. Ihre Website schickt sie an den Hub.",
  },
};
