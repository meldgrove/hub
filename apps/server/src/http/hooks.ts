import { Hono } from "hono";
import type { ModuleId } from "@hub/shared/api/modules";
import { moduleActive, type ServerModule } from "../core/modules";
import { getDb } from "../db/client";
import type { AppEnv } from "./env";
import { AppError } from "./errors";

/**
 * The modules' routes for other apps (`hooks`), at
 * /api/v1/hooks/<module id>: server to server, so without a session or the
 * same-origin check; each route checks its caller itself. A module that is
 * off answers 404, as if it did not exist.
 */
export function hookRoutes(modules: ServerModule[]) {
  const hooks = new Hono<AppEnv>();
  for (const module of modules) {
    if (!module.hooks) continue;
    const gated = new Hono<AppEnv>();
    gated.use("*", async (_c, next) => {
      if (!module.core && !(await moduleActive(getDb(), module.id as ModuleId))) {
        throw new AppError(404, "module_off", "This part of the Hub is turned off");
      }
      await next();
    });
    gated.route("/", module.hooks);
    hooks.route(`/${module.id}`, gated);
  }
  hooks.all("*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));
  return hooks;
}
