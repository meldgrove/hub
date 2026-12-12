import { setAgendaSources } from "../agenda/read";
import type { ServerModule } from "../core/modules";
import agenda from "./agenda";
import agents from "./agents";
import ai from "./ai";
import { briefModule } from "./brief";
import { staffCommands } from "../directory/commands";
import { setStaffCleanup } from "../directory/access";
import { connectionsModule, clearStaffLinks } from "./connections";
import { handbookModule } from "./handbook";
import { logbookModule } from "./logbook";
import { meetingsModule } from "./meetings";
import meta from "./meta";
import people from "./people";
import search from "./search";
import { switcherModule } from "./switcher";

/**
 * Every module of the Hub. Only `http/app.ts` and the worker read this list;
 * modules use each other through their `index.ts` (`docs/architecture.md`).
 */
export const MODULES: ServerModule[] = [
  { id: "meta", core: true, api: meta },
  { id: "people", core: true, api: people, commands: staffCommands },
  { id: "ai", core: true, api: ai },
  { id: "search", core: true, api: search },
  { id: "agents", core: true, api: agents },
  { id: "agenda", core: true, api: agenda },
  switcherModule,
  connectionsModule,
  briefModule,
  logbookModule,
  meetingsModule,
  handbookModule,
];

// The agenda reads the modules' sources; core code does not import modules.
setAgendaSources(MODULES);
setStaffCleanup(clearStaffLinks);
