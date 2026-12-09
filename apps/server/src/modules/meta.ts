import { Hono } from "hono";
import { eq, sql } from "drizzle-orm";
import { meUpdateSchema, type AuthConfig, type Me } from "@hub/shared/api/users";
import { config } from "../config";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { teamsOf } from "../directory/teams";
import type { AppEnv } from "../http/env";
import { jsonBody, requireUser } from "../http/middleware";
import type { UserPrincipal } from "../auth/principal";

const router = new Hono<AppEnv>();

router.get("/auth-config", (c) => {
  const body: AuthConfig = { appName: config().APP_NAME, providerName: config().OIDC_PROVIDER_NAME };
  return c.json(body);
});

async function me(principal: UserPrincipal): Promise<Me> {
  const teams = await teamsOf(getDb(), [principal.id]);
  return {
    id: principal.id,
    email: principal.email,
    name: principal.name || principal.email,
    role: principal.role,
    image: principal.image,
    locale: principal.locale,
    timeZone: principal.timeZone,
    teams: teams.get(principal.id) ?? [],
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

export default router;
