import { Hono } from "hono";
import type { AppEnv } from "../http/env";
import { requireUser } from "../http/middleware";
import { emailsOf, meetingsOf, tasksOf } from "../connections/sources";

/**
 * The person's day from their own accounts, read when they look: nothing of
 * it is stored.
 */
const router = new Hono<AppEnv>();

router.get("/overview/meetings", async (c) => {
  const principal = requireUser(c);
  return c.json(await meetingsOf(principal));
});

router.get("/overview/emails", async (c) => {
  const principal = requireUser(c);
  return c.json(await emailsOf(principal));
});

router.get("/overview/tasks", async (c) => {
  const principal = requireUser(c);
  return c.json(await tasksOf(principal));
});

export default router;
