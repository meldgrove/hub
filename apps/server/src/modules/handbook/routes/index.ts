import { Hono } from "hono";
import type { AppEnv } from "../../../http/env";
import changes from "./changes";
import files from "./files";
import pages from "./pages";
import spaces from "./spaces";
import tags from "./tags";

/** The Handbook's routes under /api/v1/handbook. */
const routes = new Hono<AppEnv>();
for (const router of [spaces, pages, changes, files, tags]) routes.route("/handbook", router);

export default routes;
