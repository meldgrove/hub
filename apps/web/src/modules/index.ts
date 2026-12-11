import type { WebModule } from "@/app/modules";
import { adminModule } from "./admin";
import { agentsModule } from "./agents";
import { briefModule } from "./brief";
import { connectionsModule } from "./connections";
import { handbookModule } from "./handbook";
import { itkbModule } from "./itkb";
import { logbookModule } from "./logbook";
import { overviewModule } from "./overview";
import { peopleModule } from "./people";
import { profileModule } from "./profile";
import { projectsModule } from "./projects";
import { searchModule } from "./search";

/**
 * Every module of the Hub, in the order of their cards. Only `router.tsx`
 * reads this list; it hands it to the app (`ModulesContext`), and modules
 * use each other through their `index.ts` (`docs/architecture.md`).
 */
export const MODULES: readonly WebModule[] = [
  overviewModule,
  peopleModule,
  profileModule,
  adminModule,
  searchModule,
  connectionsModule,
  briefModule,
  logbookModule,
  itkbModule,
  projectsModule,
  handbookModule,
  agentsModule,
];
