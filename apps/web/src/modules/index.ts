import { switcherModule } from "./switcher";
import type { WebModule } from "@/app/modules";
import { adminModule } from "./admin";
import { agentsModule } from "./agents";
import { briefModule } from "./brief";
import { connectionsModule } from "./connections";
import { handbookModule } from "./handbook";
import { logbookModule } from "./logbook";
import { meetingsModule } from "./meetings";
import { overviewModule } from "./overview";
import { profileModule } from "./profile";
import { searchModule } from "./search";

/**
 * Every module of the Hub, in the order of their cards. Only `router.tsx`
 * reads this list; it hands it to the app (`ModulesContext`), and modules
 * use each other through their `index.ts` (`docs/architecture.md`).
 */
export const MODULES: readonly WebModule[] = [
  overviewModule,
  profileModule,
  switcherModule,
  adminModule,
  searchModule,
  connectionsModule,
  briefModule,
  logbookModule,
  meetingsModule,
  handbookModule,
  agentsModule,
];
