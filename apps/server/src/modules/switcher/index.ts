import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { switchCommand } from "@hub/shared/api/switcher";
import { RateLimiter, rateLimitKey } from "../../agents/oauth/rate-limit";
import type { ServerModule } from "../../core/modules";
import { clientIp } from "../../http/client-ip";
import type { AppEnv } from "../../http/env";
import { forbidden } from "../../http/errors";
import { jsonBody, requireUser } from "../../http/middleware";
import { command, receive, status } from "./service";

const api = new Hono<AppEnv>();
function session(c: Context<AppEnv>) {
  const id = requireUser(c).sessionId;
  if (!id) throw forbidden();
  return id;
}
function peer(c: Context<AppEnv>) {
  const app = c.req.query("app") ?? "crm";
  if (app !== "crm" && app !== "event") throw forbidden();
  return app;
}
api.get("/switcher", async (c) => c.json(await status(session(c), peer(c))));
api.post("/switcher", async (c) =>
  c.json(await command(session(c), await jsonBody(c, switchCommand), peer(c))),
);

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
  return c.json(
    await receive(
      c.req.header("x-meldgrove-origin"),
      c.req.header("x-meldgrove-destination"),
      await c.req.json().catch(() => null),
    ),
  );
});

export const switcherModule: ServerModule = { id: "switcher", core: true, api, hooks };
