import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { switchCommand } from "@hub/shared/api/switcher";
import { RateLimiter, rateLimitKey } from "../../agents/oauth/rate-limit";
import type { ServerModule } from "../../core/modules";
import { clientIp } from "../../http/client-ip";
import type { AppEnv } from "../../http/env";
import { forbidden } from "../../http/errors";
import { jsonBody, requireUser, requireSuperadmin } from "../../http/middleware";
import { audit } from "../../core/audit";
import { getDb } from "../../db/client";
import { switchIdentity } from "../../switch-access";
import { change, list, receive, status } from "./service";

const api = new Hono<AppEnv>();
api.use("/switcher*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
api.get("/switcher", async (c) => {
  const actor = requireUser(c);
  return c.json({ applications: await list(await switchIdentity(actor.id)) });
});
api.get("/switcher/settings", async (c) => {
  requireSuperadmin(c);
  return c.json({ peers: await status() });
});
api.post("/switcher", async (c) => {
  const actor = requireSuperadmin(c);
  const input = await jsonBody(c, switchCommand);
  if (!(await change(await switchIdentity(actor.id), input)))
    throw forbidden("App connection failed. Check the code and both superadmin accounts.");
  await audit(getDb(), actor, {
    action: "switcher." + input.action,
    entityType: "application",
    entityId: input.app,
    summary: "App switcher " + input.action + " (" + input.app + ")",
  });
  return c.json({ ok: true });
});

const hooks = new Hono<AppEnv>();
const limit = new RateLimiter({ burst: 300, perMinute: 1200 });
hooks.post("/", bodyLimit({ maxSize: 2048 }), async (c) => {
  if (limit.take(rateLimitKey(clientIp(c)))) return c.json({ ok: false }, 429);
  if (
    c.req.header("origin") ||
    c.req.header("cookie") ||
    !c.req.header("content-type")?.startsWith("application/json")
  )
    throw forbidden();
  c.header("Cache-Control", "no-store");
  const result = await receive(
    c.req.header("x-meldgrove-origin"),
    c.req.header("x-meldgrove-destination"),
    await c.req.json().catch(() => null),
  );
  if (!result) throw forbidden();
  return c.json(result);
});

export const switcherModule: ServerModule = {
  id: "switcher",
  core: true,
  api,
  hooks,
  secrets: [
    { table: "switcher_pairs", column: "proof" },
    // Links of earlier releases, together with plain challenges.
    { table: "app_switch_links", column: "proof", expires: true },
  ],
};
