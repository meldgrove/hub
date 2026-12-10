import type { AnyRoute } from "@tanstack/react-router";
import { routes as admin } from "./admin/routes";
import { routes as logbook } from "./logbook/routes";
import { routes as people } from "./people/routes";
import { routes as profile } from "./profile/routes";

/** Routes of every module inside the signed-in app (the overview is the home route). Add new modules here. */
export const appRoutes: AnyRoute[] = [...logbook, ...people, ...admin, ...profile];
