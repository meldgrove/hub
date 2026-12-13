import { Hono, type Context } from "hono";
import { messages as updateMessages } from "@meldgrove/ui/updates/core";
import { confirmedUpdateChannel, createUpdatesHandler } from "@meldgrove/ui/updates/server";
import { config } from "../config";
import { audit } from "../core/audit";
import { getDb } from "../db/client";
import type { AppEnv } from "../http/env";
import { requireSuperadmin } from "../http/middleware";

const updates = createUpdatesHandler(() => {
  const { APP_VERSION, UPDATER_URL, UPDATER_TOKEN } = config();
  return { appVersion: APP_VERSION, url: UPDATER_URL, token: UPDATER_TOKEN };
});
const router = new Hono<AppEnv>();

async function respond(c: Context<AppEnv>, action: "status" | "check" | "install" | "channel") {
  const actor = requireSuperadmin(c);
  const request = action === "install" ? c.req.raw.clone() : undefined;
  const response = await updates.respond(action, c.req.raw);
  if (request && response.status === 202) {
    // The shared handler accepts only a release or a complete, pinned offer.
    const offer = (await request.json()) as { version: string; source?: string; digest?: string };
    await audit(getDb(), actor, {
      action: "update.install",
      entityType: "update",
      entityId: offer.version,
      summary: ["Requested Hub", offer.version, offer.source ?? "stable", offer.digest]
        .filter(Boolean)
        .join(" "),
    });
  }
  const channel = action === "channel" ? await confirmedUpdateChannel(response) : null;
  if (channel) {
    await audit(getDb(), actor, {
      action: "update.channel",
      entityType: "update",
      entityId: channel,
      summary: `Switched updates to ${updateMessages.en[channel]}`,
    });
  }
  return c.newResponse(response.body, response);
}
router.get("/", (c) => respond(c, "status"));
for (const action of ["check", "install", "channel"] as const)
  router.post("/" + action, (c) => respond(c, action));
export default router;
