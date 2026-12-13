import { Hono } from "hono";
import {
  readCrmFollowUps,
  updateCrmFollowUp,
  crmConfirmSchema,
  crmLookupSchema,
  crmPolicyInput,
} from "@hub/shared/api/crm";
import { resolvePrincipal } from "../../auth/resolve";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { AppError, unauthorized } from "../../http/errors";
import { jsonBody, requireFreshVerification, requireSuperadmin, requireUser } from "../../http/middleware";
import { begin, callback, confirm, disconnect } from "./crm-account";
import { publicPolicy, saveCrmPolicy } from "./crm-policy";
import { listFollowUps, changeFollowUp } from "./crm-provider";
import { searchCrm, withFollowUps } from "./crm-search";

const crm = new Hono<AppEnv>();

crm.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  c.header("Referrer-Policy", "no-referrer");
  await next();
});

crm.get("/policy", async (c) => {
  requireSuperadmin(c);
  return c.json(await publicPolicy());
});

crm.put("/policy", async (c) => {
  const actor = requireSuperadmin(c);
  return c.json(await saveCrmPolicy(actor.id, await jsonBody(c, crmPolicyInput)));
});

for (const path of ["/start", "/follow-ups/start"]) {
  crm.post(path, async (c) => {
    const actor = requireUser(c);
    requireFreshVerification(actor);
    return c.json({ url: await begin(actor, path === "/follow-ups/start") });
  });
}

crm.post("/follow-ups", async (c) => {
  const actor = requireUser(c);
  const { binding } = await jsonBody(c, readCrmFollowUps);
  const result = await withFollowUps(actor.id, binding, c.req.raw.signal, listFollowUps);
  const current = await resolvePrincipal(getDb(), c.req.raw.headers);
  if (!current || current.id !== actor.id || current.sessionId !== actor.sessionId) throw unauthorized();
  return c.json(result);
});
crm.post("/follow-ups/change", async (c) => {
  const actor = requireUser(c);
  const { binding, change } = await jsonBody(c, updateCrmFollowUp);
  await withFollowUps(actor.id, binding, c.req.raw.signal, (origin, token, signal) =>
    changeFollowUp(origin, token, signal, change),
  );
  return c.body(null, 204);
});

crm.get("/callback", async (c) => {
  const user = c.get("principal");
  if (!user) return c.redirect("/");
  const state = c.req.queries("state");
  const code = c.req.queries("code");
  const failed = "/settings?provider=crm&connection=failed";
  if (state?.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(state[0]!)) return c.redirect(failed);
  try {
    const result = await callback(
      user,
      state[0]!,
      code?.length === 1 && !c.req.query("error") ? code[0] : undefined,
    );
    return c.redirect(
      result === "pending" ? "/settings#connections" : "/settings?provider=crm&connection=" + result,
    );
  } catch (error) {
    if (error instanceof AppError) return c.redirect(failed);
    throw error;
  }
});

crm.post("/confirm", async (c) => {
  const actor = requireUser(c);
  const { id, approve } = await jsonBody(c, crmConfirmSchema);
  await confirm(actor, id, approve);
  return c.body(null, 204);
});

crm.delete("/", async (c) => {
  await disconnect(requireUser(c).id);
  return c.body(null, 204);
});

crm.post("/search", async (c) => {
  const actor = requireUser(c);
  const { query, binding } = await jsonBody(c, crmLookupSchema);
  const result = await searchCrm({ userId: actor.id, approval: binding }, query, c.req.raw.signal);
  const current = await resolvePrincipal(getDb(), c.req.raw.headers);
  if (!current || current.id !== actor.id || current.sessionId !== actor.sessionId) throw unauthorized();
  return c.json(result);
});
export default crm;
