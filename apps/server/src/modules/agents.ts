import { Hono } from "hono";
import {
  activityListQuerySchema,
  oauthDecisionSchema,
  serviceTokenCreateSchema,
  serviceTokenTeamsSchema,
  type ActivityList,
  type ConnectedAppList,
  type OauthDecisionResult,
  type ServiceToken,
  type ServiceTokenCreated,
  type ServiceTokenList,
} from "@hub/shared/api/agents";
import { listActivity } from "../agents/activity";
import { connectedApps, disconnectApp } from "../agents/apps";
import { decideRequest, describeRequest, mcpUrl } from "../agents/oauth/flow";
import {
  activeTeams,
  createServiceToken,
  listServiceTokens,
  revokeServiceToken,
  setServiceTokenTeams,
} from "../agents/service-tokens";
import { config } from "../config";
import { getDb } from "../db/client";
import type { AppEnv } from "../http/env";
import { idParam, jsonBody, queryOf, requireAdmin, requireUser } from "../http/middleware";

/**
 * AI apps and bots (core): the consent screen of an app's sign-in, the apps
 * a person connected (My settings), the service tokens of bots and the log
 * of what apps and bots asked (Administration). Signed-in people in the web app only; apps and bots
 * themselves use /oauth, /mcp and /api/v1/knowledge (`agents/`).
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

router.get("/agents/service-tokens", async (c) => {
  requireAdmin(c);
  const body: ServiceTokenList = {
    items: await listServiceTokens(getDb()),
    searchUrl: `${config().APP_URL}/api/v1/knowledge/search`,
    teams: await activeTeams(getDb()),
  };
  return c.json(body);
});

/** A new token for a bot; the answer holds its secret, the only time it is shown. */
router.post("/agents/service-tokens", async (c) => {
  const actor = requireAdmin(c);
  const input = await jsonBody(c, serviceTokenCreateSchema);
  const body: ServiceTokenCreated = await createServiceToken(getDb(), actor, input);
  return c.json(body, 201);
});

/** The teams whose documents a token's bot reads too (all at once). */
router.put("/agents/service-tokens/:id/teams", async (c) => {
  const actor = requireAdmin(c);
  const id = idParam(c);
  const { teamIds } = await jsonBody(c, serviceTokenTeamsSchema);
  const body: ServiceToken = await setServiceTokenTeams(getDb(), actor, id, teamIds);
  return c.json(body);
});

router.delete("/agents/service-tokens/:id", async (c) => {
  const actor = requireAdmin(c);
  await revokeServiceToken(getDb(), actor, idParam(c));
  return c.body(null, 204);
});

/** What AI apps and bots asked, newest first (admins). */
router.get("/agents/activity", async (c) => {
  requireAdmin(c);
  const body: ActivityList = await listActivity(getDb(), queryOf(c, activityListQuerySchema));
  return c.json(body);
});

export default router;
