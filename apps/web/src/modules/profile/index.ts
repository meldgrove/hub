import type { WebModule } from "@/app/modules";
import { routes } from "./routes";

/** My settings: the person's own settings, and the settings cards of the active modules. */
export const profileModule: WebModule = { id: "profile", core: true, routes };
