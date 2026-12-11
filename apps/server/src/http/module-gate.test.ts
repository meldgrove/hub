import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { MODULES } from "../modules";
import type { AppEnv } from "./env";
import { segmentOwners } from "./module-gate";

const routes = (...paths: string[]) => {
  const router = new Hono<AppEnv>();
  for (const path of paths) router.get(path, (c) => c.body(null));
  return router;
};

describe("module paths", () => {
  it("belong to one module each", () => {
    const owners = segmentOwners(MODULES);
    expect(owners.get("logbook")?.id).toBe("logbook");
    expect(owners.get("overview")?.id).toBe("connections");
    expect(owners.get("brief")?.id).toBe("brief");
    expect(owners.get("me")?.id).toBe("meta");
  });

  it("refuse a segment that two modules use, or a route outside a module's paths", () => {
    expect(() =>
      segmentOwners([
        { id: "logbook", api: routes("/logbook/timeline") },
        { id: "brief", api: routes("/logbook/brief") },
      ]),
    ).toThrow("Modules logbook and brief both use /api/v1/logbook");
    expect(() => segmentOwners([{ id: "logbook", api: routes("/*") }])).toThrow("outside its own paths");
  });
});
