import type { WebModule } from "@/app/modules";
import { routes } from "./routes";

/** Search across the Hub (core): the page behind the frame search's "Show all results". */
export const searchModule: WebModule = { id: "search", core: true, routes };
