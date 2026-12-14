import { Hono } from "hono";
import { eq, sql } from "drizzle-orm";
import { moduleIdSchema, moduleUpdateSchema, type ModuleList } from "@hub/shared/api/modules";
import { meUpdateSchema, type AuthConfig, type Me } from "@hub/shared/api/users";
import { config } from "../config";
import { audit } from "../core/audit";
import { activeModules, enableModule, moduleStates } from "../core/modules";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { teamsOf } from "../directory/teams";
import type { AppEnv } from "../http/env";
import { notFound } from "../http/errors";
import { jsonBody, requireAdmin, requireUser } from "../http/middleware";
import type { UserPrincipal } from "../auth/principal";
import updates from "./updates";

const router = new Hono<AppEnv>();
router.route("/admin/updates", updates);

router.get("/auth-config", (c) => {
  const body: AuthConfig = { appName: config().APP_NAME, providerName: config().OIDC_PROVIDER_NAME };
  return c.json(body);
});

async function me(principal: UserPrincipal): Promise<Me> {
  const db = getDb();
  const { IAM_NATIVE, OIDC_ISSUER } = config();
  const [teams, modules] = await Promise.all([teamsOf(db, [principal.id]), activeModules(db)]);
  return {
    id: principal.id,
    ...(IAM_NATIVE && { nativeAccountUrl: OIDC_ISSUER + "/account" }),
    email: principal.email,
    name: principal.name || principal.email,
    role: principal.role,
    image: principal.image,
    locale: principal.locale,
    timeZone: principal.timeZone,
    teams: teams.get(principal.id) ?? [],
    modules: [...modules],
  };
}

router.get("/me", async (c) => {
  const principal = requireUser(c);
  return c.json(await me(principal));
});

/** The person's own settings: language and time zone. */
router.patch("/me", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, meUpdateSchema);
  await getDb()
    .update(users)
    .set({ ...input, updatedAt: sql`now()` })
    .where(eq(users.id, principal.id));
  return c.json(await me({ ...principal, ...input }));
});

/** The modules admins can turn off, with their state. */
router.get("/modules", async (c) => {
  requireAdmin(c);
  const body: ModuleList = { modules: await moduleStates(getDb()) };
  return c.json(body);
});

/** Turns a module on or off for everyone. Its data stays either way. */
router.put("/modules/:id", async (c) => {
  const actor = requireAdmin(c);
  const id = moduleIdSchema.safeParse(c.req.param("id"));
  if (!id.success) throw notFound();
  const { enabled } = await jsonBody(c, moduleUpdateSchema);
  const db = getDb();
  await db.transaction(async (tx) => {
    await enableModule(tx, id.data, enabled);
    await audit(tx, actor, {
      action: enabled ? "module.enabled" : "module.disabled",
      entityType: "module",
      entityId: id.data,
      summary: `Module ${id.data} turned ${enabled ? "on" : "off"}`,
    });
  });
  const body: ModuleList = { modules: await moduleStates(db) };
  return c.json(body);
});

export default router;
