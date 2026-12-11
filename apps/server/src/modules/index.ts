import { setAgendaSources } from "../agenda/read";
import type { ServerModule } from "../core/modules";
import agenda from "./agenda";
import agents from "./agents";
import ai from "./ai";
import { briefModule } from "./brief";
import { connectionsModule } from "./connections";
import { handbookModule } from "./handbook";
import { logbookModule } from "./logbook";
import { meetingsModule } from "./meetings";
import meta from "./meta";
import people from "./people";
import { projectsModule } from "./projects";
import search from "./search";

/**
 * Every module of the Hub. Only `http/app.ts` and the worker read this list;
 * modules use each other through their `index.ts` (`docs/architecture.md`).
 */
export const MODULES: ServerModule[] = [
  { id: "meta", core: true, api: meta },
  { id: "people", core: true, api: people },
  { id: "ai", core: true, api: ai },
  { id: "search", core: true, api: search },
  { id: "agents", core: true, api: agents },
  { id: "agenda", core: true, api: agenda },
  connectionsModule,
  briefModule,
  logbookModule,
  projectsModule,
  meetingsModule,
  handbookModule,
];

// The agenda reads the modules' sources; core code does not import modules.
setAgendaSources(MODULES);
