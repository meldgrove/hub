import type { WebModule } from "@/app/modules";
import { routes } from "./routes";

/** Everyone with access, with their teams. */
export const peopleModule: WebModule = {
  id: "people",
  core: true,
  routes,
  nav: [{ to: "/people", label: { en: "People", de: "Personen" }, order: 30, shortcut: "p" }],
};
