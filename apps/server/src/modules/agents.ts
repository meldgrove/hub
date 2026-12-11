import { Hono } from "hono";
import { oauthDecisionSchema, type ConnectedAppList, type OauthDecisionResult } from "@hub/shared/api/agents";
import { connectedApps, disconnectApp } from "../agents/apps";
import { decideRequest, describeRequest, mcpUrl } from "../agents/oauth/flow";
import { getDb } from "../db/client";
import type { AppEnv } from "../http/env";
import { idParam, jsonBody, requireUser } from "../http/middleware";

/**
 * AI apps (core): the consent screen of an app's sign-in, and the apps a
 * person connected (My settings). Signed-in people in the web app only;
 * apps themselves use /oauth and /mcp (`agents/`).
 */
const router = new Hono<AppEnv>();

router.get("/agents/requests/:id", async (c) => {
  const principal = requireUser(c);
  return c.json(await describeRequest(getDb(), principal, idParam(c)));
});

/** Approves or denies a sign-in; the answer says where the browser goes next. */
router.post("/agents/requests/:id", async (c) => {
  const principal = requireUser(c);
  const id = idParam(c);
  const { approve } = await jsonBody(c, oauthDecisionSchema);
  const body: OauthDecisionResult = { redirectUrl: await decideRequest(getDb(), principal, id, approve) };
  return c.json(body);
});

router.get("/agents/apps", async (c) => {
  const principal = requireUser(c);
  const body: ConnectedAppList = { items: await connectedApps(getDb(), principal.id), mcpUrl: mcpUrl() };
  return c.json(body);
});

router.delete("/agents/apps/:id", async (c) => {
  const principal = requireUser(c);
  await disconnectApp(getDb(), principal.id, idParam(c));
  return c.body(null, 204);
});

export default router;
