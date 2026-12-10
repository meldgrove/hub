import brief from "./brief";
import connections from "./connections";
import logbook from "./logbook/routes";
import meta from "./meta";
import overview from "./overview";
import people from "./people";

/** Routers mounted under /api/v1. */
export const API_MODULES = [meta, people, connections, overview, brief, logbook];
