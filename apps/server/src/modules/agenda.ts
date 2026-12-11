import { Hono } from "hono";
import { agendaQuerySchema, agendaSourceSchema } from "@hub/shared/api/agenda";
import { agendaSourceActive, agendaWindow, readAgendaPart } from "../agenda/read";
import type { AppEnv } from "../http/env";
import { notFound } from "../http/errors";
import { queryOf, requireUser } from "../http/middleware";

/**
 * The agenda (core): what waits for the signed-in person in one source,
 * due today or in the next `days`, and what waits without a date.
 */
const router = new Hono<AppEnv>();

router.get("/agenda/:source", async (c) => {
  const principal = requireUser(c);
  const source = agendaSourceSchema.safeParse(c.req.param("source"));
  if (!source.success || !(await agendaSourceActive(source.data))) {
    throw notFound("This part of the agenda does not exist");
  }
  const { days } = queryOf(c, agendaQuerySchema);
  return c.json(await readAgendaPart(source.data, principal, agendaWindow(principal, new Date(), days)));
});

export default router;
