import { Hono, type Context } from "hono";
import {
  commentInputSchema,
  parseProjectRef,
  parseTaskRef,
  projectInputSchema,
  projectListQuerySchema,
  taskInputSchema,
  taskListQuerySchema,
  taskUpdateSchema,
} from "@hub/shared/api/projects";
import type { UserPrincipal } from "../../auth/principal";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { notFound } from "../../http/errors";
import { idParam, jsonBody, queryOf, requireUser } from "../../http/middleware";
import {
  addComment,
  createProject,
  createTask,
  setArchived,
  undoEvent,
  updateProject,
  updateTask,
} from "./commands";
import {
  findProject,
  findTask,
  listProjects,
  listTasks,
  myTasks,
  projectDetail,
  projectHistory,
  projectOptions,
  taskDetail,
} from "./queries";
import type { Changer } from "./rules";

/*
 * The projects' API under /api/v1/projects (docs/projects.md). Every member
 * reads every project; the rules in rules.ts decide who changes what.
 * Projects are addressed as P-<number>, tasks as T-<number>.
 */

const router = new Hono<AppEnv>();

const changerOf = (principal: UserPrincipal): Changer => ({
  personId: principal.id,
  isAdmin: principal.role === "admin",
  app: null,
});
const viewerOf = (principal: UserPrincipal) => ({
  personId: principal.id,
  isAdmin: principal.role === "admin",
});

async function projectOf(c: Context<AppEnv>) {
  const number = parseProjectRef(c.req.param("ref") ?? "");
  const project = number ? await findProject(getDb(), number) : undefined;
  if (!project) throw notFound("This project does not exist");
  return project;
}

async function taskOf(c: Context<AppEnv>) {
  const number = parseTaskRef(c.req.param("ref") ?? "");
  const task = number ? await findTask(getDb(), number) : undefined;
  if (!task) throw notFound("This task does not exist");
  return task;
}

router.get("/projects", async (c) => {
  requireUser(c);
  return c.json({ items: await listProjects(getDb(), queryOf(c, projectListQuerySchema)) });
});

router.post("/projects", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, projectInputSchema);
  return c.json(await createProject(getDb(), changerOf(principal), input), 201);
});

/** People and teams for the forms and filters. */
router.get("/projects/options", async (c) => {
  requireUser(c);
  return c.json(await projectOptions(getDb()));
});

/** The signed-in person's open tasks (My tasks, the overview card). */
router.get("/projects/my-tasks", async (c) => {
  const principal = requireUser(c);
  return c.json({ items: await myTasks(getDb(), principal.id) });
});

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

router.get("/projects/tasks/:ref", async (c) => {
  const principal = requireUser(c);
  const task = await taskOf(c);
  return c.json(await taskDetail(getDb(), viewerOf(principal), task.id));
});

router.patch("/projects/tasks/:ref", async (c) => {
  const principal = requireUser(c);
  const task = await taskOf(c);
  const update = await jsonBody(c, taskUpdateSchema);
  return c.json(await updateTask(getDb(), changerOf(principal), task.id, update));
});

router.post("/projects/tasks/:ref/archive", async (c) => {
  const principal = requireUser(c);
  const task = await taskOf(c);
  return c.json(await setArchived(getDb(), changerOf(principal), task.id, true));
});

router.post("/projects/tasks/:ref/restore", async (c) => {
  const principal = requireUser(c);
  const task = await taskOf(c);
  return c.json(await setArchived(getDb(), changerOf(principal), task.id, false));
});

router.post("/projects/tasks/:ref/comments", async (c) => {
  const principal = requireUser(c);
  const task = await taskOf(c);
  const input = await jsonBody(c, commentInputSchema);
  return c.json(await addComment(getDb(), changerOf(principal), task.id, input), 201);
});

/** Reverts one change of a task's history. */
router.post("/projects/changes/:id/undo", async (c) => {
  const principal = requireUser(c);
  await undoEvent(getDb(), changerOf(principal), idParam(c));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

router.get("/projects/:ref", async (c) => {
  const principal = requireUser(c);
  const project = await projectOf(c);
  return c.json(await projectDetail(getDb(), viewerOf(principal), project.id));
});

router.put("/projects/:ref", async (c) => {
  const principal = requireUser(c);
  const project = await projectOf(c);
  const input = await jsonBody(c, projectInputSchema);
  return c.json(await updateProject(getDb(), changerOf(principal), project.id, input));
});

router.get("/projects/:ref/tasks", async (c) => {
  requireUser(c);
  const project = await projectOf(c);
  return c.json({ items: await listTasks(getDb(), project.id, queryOf(c, taskListQuerySchema)) });
});

router.post("/projects/:ref/tasks", async (c) => {
  const principal = requireUser(c);
  const project = await projectOf(c);
  const input = await jsonBody(c, taskInputSchema);
  return c.json(await createTask(getDb(), changerOf(principal), project.id, input), 201);
});

router.get("/projects/:ref/history", async (c) => {
  const principal = requireUser(c);
  const project = await projectOf(c);
  return c.json({ items: await projectHistory(getDb(), viewerOf(principal), project.id) });
});

export default router;
