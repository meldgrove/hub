import type { MiddlewareHandler } from "hono";
import type { ModuleId } from "@hub/shared/api/modules";
import { moduleActive, type ServerModule } from "../core/modules";
import { getDb } from "../db/client";
import type { AppEnv } from "./env";
import { AppError } from "./errors";

const firstSegment = (path: string) => path.split("/").find(Boolean) ?? "";

/**
 * Which module owns each first path segment under /api/v1 (`/logbook/...`
 * belongs to the Logbook). Two modules with the same segment are a
 * programming error.
 */
export function segmentOwners(modules: ServerModule[]): Map<string, ServerModule> {
  const owners = new Map<string, ServerModule>();
  for (const module of modules) {
    for (const route of module.api?.routes ?? []) {
      const segment = firstSegment(route.path);
      if (!segment || segment === "*") {
        throw new Error(`Module ${module.id} has a route outside its own paths: ${route.path}`);
      }
      const owner = owners.get(segment);
      if (owner && owner !== module) {
        throw new Error(`Modules ${owner.id} and ${module.id} both use /api/v1/${segment}`);
      }
      owners.set(segment, module);
    }
  }
  return owners;
}

/** Answers 404 for the API of a module that is off, as if it did not exist. */
export function moduleGate(modules: ServerModule[], prefix: string): MiddlewareHandler<AppEnv> {
  const owners = segmentOwners(modules);
  return async (c, next) => {
    const owner = owners.get(firstSegment(c.req.path.slice(prefix.length)));
    if (owner && !owner.core && !(await moduleActive(getDb(), owner.id as ModuleId))) {
      throw new AppError(404, "module_off", "This part of the Hub is turned off");
    }
    await next();
  };
}
