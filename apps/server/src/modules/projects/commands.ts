import { and, count, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import {
  AI_CHANGES_PER_HOUR,
  type CommentInput,
  type HistoryAction,
  type ProjectInput,
  type ProjectRef,
  type TaskInput,
  type TaskMove,
  type TaskRef,
  type TaskUpdate,
} from "@hub/shared/api/projects";
import type { DbOrTx } from "../../db/client";
import { teams, users } from "../../db/schema";
import { AppError, conflict, forbidden, notFound, validationError } from "../../http/errors";
import { noteChanged } from "../../knowledge/source";
import { projectKey, taskKey } from "./keys";
import {
  canEditProject,
  canEditTask,
  canSeeTask,
  changesOf,
  undoPlan,
  withinAiLimit,
  type Changer,
  type ProjectAccess,
} from "./rules";
import {
  projectComments,
  projectEvents,
  projectMembers,
  projects,
  projectTasks,
  type Change,
} from "./schema";

/*
 * Every change to projects, tasks and comments. Each runs in a transaction,
 * checks the rules (rules.ts) under a row lock, and records an event in
 * `project_events` with the AI app that made it, which also queues the
 * project or task for search. A task in the inbox (no project) is "not
 * found" for everyone but its assignee and creator.
 */

async function recordEvent(
  tx: DbOrTx,
  who: Changer,
  event: {
    projectId: string | null;
    taskId?: string;
    commentId?: string;
    action: HistoryAction;
    changes?: Record<string, Change>;
    undoes?: string;
  },
) {
  const [row] = await tx
    .insert(projectEvents)
    .values({
      projectId: event.projectId,
      taskId: event.taskId ?? null,
      commentId: event.commentId ?? null,
      actorId: who.personId,
      app: who.app,
      action: event.action,
      changes: event.changes ?? {},
      undoes: event.undoes ?? null,
    })
    .returning({ id: projectEvents.id });
  // An archived task leaves search; an inbox task's readers are its assignee and creator.
  const narrowsAccess =
    event.action === "task.archived" || (event.projectId === null && event.changes?.assigneeId !== undefined);
  await noteChanged(tx, "projects", event.taskId ? taskKey(event.taskId) : projectKey(event.projectId!), {
    narrowsAccess,
  });
  return row!.id;
}

/** AI apps make at most AI_CHANGES_PER_HOUR changes per person per hour; people in the Hub have no limit. */
async function checkAiLimit(tx: DbOrTx, who: Changer) {
  if (!who.app) return;
  // One AI change per person at a time: without the lock, parallel calls each
  // counted the changes committed before them and all went past the limit.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub.projects.ai'), hashtext(${who.personId}))`);
  const [made] = await tx
    .select({ value: count() })
    .from(projectEvents)
    .where(
      and(
        eq(projectEvents.actorId, who.personId),
        isNotNull(projectEvents.app),
        gt(projectEvents.createdAt, sql`now() - interval '1 hour'`),
      ),
    );
  if (!withinAiLimit(made?.value ?? 0)) {
    throw new AppError(
      429,
      "too_many_changes",
      `AI apps made ${AI_CHANGES_PER_HOUR} changes for you in the last hour. Make more changes in the Hub, or try again later.`,
    );
  }
}

/** Fails unless every one of `ids` is a person with access. */
async function checkPeople(tx: DbOrTx, ids: (string | null | undefined)[], field: string) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return;
  const found = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, wanted), isNotNull(users.role)));
  if (found.length !== wanted.length) throw validationError({ [field]: "Choose people with access" });
}

/** The project locked for the change, with its members. */
async function lockProject(tx: DbOrTx, projectId: string) {
  const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
  if (!project) throw notFound("This project does not exist");
  const members = await tx
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId));
  const memberIds = members.map((member) => member.userId).sort();
  return { project, access: { ownerId: project.ownerId, memberIds } satisfies ProjectAccess };
}

/**
 * The task locked for the change, with the access of its project (null in
 * the inbox). A task `who` may not see does not exist for them.
 */
async function lockTask(tx: DbOrTx, who: Changer, taskId: string) {
  const [task] = await tx.select().from(projectTasks).where(eq(projectTasks.id, taskId)).for("update");
  if (!task || !canSeeTask(who, task)) throw notFound("This task does not exist");
  if (!task.projectId) return { task, access: null };
  const members = await tx
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(eq(projectMembers.projectId, task.projectId));
  const [project] = await tx
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.id, task.projectId));
  const access: ProjectAccess = { ownerId: project!.ownerId, memberIds: members.map((m) => m.userId) };
  return { task, access };
}

const NOT_YOURS = "Only the project's owner, members, admins and the assignee change this task";
const NOT_YOURS_INBOX = "Only the task's assignee and the person who created it change it";
const notYours = (access: ProjectAccess | null) => forbidden(access ? NOT_YOURS : NOT_YOURS_INBOX);

async function checkTeam(tx: DbOrTx, teamId: string | null, current: string | null) {
  if (!teamId || teamId === current) return;
  const [team] = await tx.select({ active: teams.isActive }).from(teams).where(eq(teams.id, teamId));
  if (!team?.active) throw validationError({ teamId: "Choose an active team" });
}

type ProjectFields = Pick<
  ProjectInput,
  "name" | "goal" | "status" | "ownerId" | "teamId" | "startDate" | "deadline" | "instructions" | "links"
>;

const projectValues = (input: ProjectFields) => ({
  name: input.name,
  goal: input.goal,
  status: input.status,
  ownerId: input.ownerId,
  teamId: input.teamId,
  startDate: input.startDate,
  deadline: input.deadline,
  instructions: input.instructions,
  links: input.links,
});

export async function createProject(db: DbOrTx, who: Changer, input: ProjectInput): Promise<ProjectRef> {
  return db.transaction(async (tx) => {
    await checkPeople(tx, [input.ownerId], "ownerId");
    await checkPeople(tx, input.memberIds, "memberIds");
    await checkTeam(tx, input.teamId, null);
    const [project] = await tx
      .insert(projects)
      .values({ ...projectValues(input), createdBy: who.personId })
      .returning({ id: projects.id, number: projects.number });
    const memberIds = input.memberIds.filter((id) => id !== input.ownerId);
    if (memberIds.length > 0) {
      await tx.insert(projectMembers).values(memberIds.map((userId) => ({ projectId: project!.id, userId })));
    }
    await recordEvent(tx, who, { projectId: project!.id, action: "project.created" });
    return project!;
  });
}

export async function updateProject(
  db: DbOrTx,
  who: Changer,
  projectId: string,
  input: ProjectInput,
): Promise<{ changed: boolean }> {
  return db.transaction(async (tx) => {
    const { project, access } = await lockProject(tx, projectId);
    if (!canEditProject(who, access))
      throw forbidden("Only the project's owner, members and admins change it");
    const memberIds = input.memberIds.filter((id) => id !== input.ownerId).sort();
    const changes = changesOf(
      { ...projectValues(project), memberIds: access.memberIds },
      { ...projectValues(input), memberIds },
    );
    if (Object.keys(changes).length === 0) return { changed: false };
    if (changes.ownerId) await checkPeople(tx, [input.ownerId], "ownerId");
    if (changes.memberIds) {
      const added = memberIds.filter((id) => !access.memberIds.includes(id));
      await checkPeople(tx, added, "memberIds");
    }
    await checkTeam(tx, input.teamId, project.teamId);
    await tx
      .update(projects)
      .set({ ...projectValues(input), updatedAt: sql`now()` })
      .where(eq(projects.id, projectId));
    if (changes.memberIds) {
      await tx.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
      if (memberIds.length > 0) {
        await tx.insert(projectMembers).values(memberIds.map((userId) => ({ projectId, userId })));
      }
    }
    await recordEvent(tx, who, { projectId, action: "project.updated", changes });
    // Its tasks show the project's name in search.
    if (changes.name) {
      const tasks = await tx
        .select({ id: projectTasks.id })
        .from(projectTasks)
        .where(eq(projectTasks.projectId, projectId));
      for (const task of tasks) await noteChanged(tx, "projects", taskKey(task.id));
    }
    return { changed: true };
  });
}

/**
 * A new task in a project, or in the inbox with `projectId` null: there
 * everyone with access may add one, which only they and its assignee see.
 */
export async function createTask(
  db: DbOrTx,
  who: Changer,
  projectId: string | null,
  input: TaskInput,
): Promise<TaskRef> {
  return db.transaction(async (tx) => {
    if (projectId) {
      const { access } = await lockProject(tx, projectId);
      if (!canEditProject(who, access)) {
        throw forbidden("Only the project's owner, members and admins add tasks");
      }
    }
    await checkAiLimit(tx, who);
    await checkPeople(tx, [input.assigneeId], "assigneeId");
    const [task] = await tx
      .insert(projectTasks)
      .values({
        projectId,
        title: input.title,
        description: input.description,
        status: input.status,
        priority: input.priority,
        assigneeId: input.assigneeId,
        dueDate: input.dueDate,
        createdBy: who.personId,
      })
      .returning({ id: projectTasks.id, number: projectTasks.number });
    await recordEvent(tx, who, { projectId, taskId: task!.id, action: "task.created" });
    return task!;
  });
}

/** A task in the inbox, for other modules (Meetings): seen by its assignee and `who`. */
export function createInboxTask(
  db: DbOrTx,
  who: Changer,
  input: { title: string; description: string; assigneeId: string | null; dueDate: string | null },
): Promise<TaskRef> {
  return createTask(db, who, null, { ...input, status: "todo", priority: "normal" });
}

/** The fields of a task that changes and undo set. */
const taskFields = (task: typeof projectTasks.$inferSelect) => ({
  title: task.title,
  description: task.description,
  status: task.status,
  priority: task.priority,
  assigneeId: task.assigneeId,
  dueDate: task.dueDate,
});

const TASK_FIELDS = new Set(Object.keys(taskFields({} as typeof projectTasks.$inferSelect)));

export async function updateTask(
  db: DbOrTx,
  who: Changer,
  taskId: string,
  update: TaskUpdate,
): Promise<{ changed: boolean }> {
  return db.transaction(async (tx) => {
    const { task, access } = await lockTask(tx, who, taskId);
    if (!canEditTask(who, access, task)) throw notYours(access);
    if (task.archivedAt) throw conflict("This task is archived. Restore it first.");
    const changes = changesOf(taskFields(task), update);
    if (Object.keys(changes).length === 0) return { changed: false };
    await checkAiLimit(tx, who);
    if (changes.assigneeId) await checkPeople(tx, [update.assigneeId], "assigneeId");
    const values = Object.fromEntries(Object.entries(changes).map(([field, change]) => [field, change.to]));
    await tx
      .update(projectTasks)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(projectTasks.id, taskId));
    await recordEvent(tx, who, { projectId: task.projectId, taskId, action: "task.updated", changes });
    return { changed: true };
  });
}

/** Takes a task out of its project (archived = true) or brings it back. Nothing is deleted. */
export async function setArchived(db: DbOrTx, who: Changer, taskId: string, archived: boolean) {
  return db.transaction(async (tx) => {
    const { task, access } = await lockTask(tx, who, taskId);
    if (!canEditTask(who, access, task)) throw notYours(access);
    if (Boolean(task.archivedAt) === archived) return { changed: false };
    await tx
      .update(projectTasks)
      .set({ archivedAt: archived ? sql`now()` : null, updatedAt: sql`now()` })
      .where(eq(projectTasks.id, taskId));
    await recordEvent(tx, who, {
      projectId: task.projectId,
      taskId,
      action: archived ? "task.archived" : "task.restored",
    });
    return { changed: true };
  });
}

/**
 * Moves a task from the inbox into a project, for whoever may change the
 * task and add tasks to the project. From then on everyone sees it.
 */
export async function moveTask(db: DbOrTx, who: Changer, taskId: string, move: TaskMove) {
  return db.transaction(async (tx) => {
    const { task, access } = await lockTask(tx, who, taskId);
    if (!canEditTask(who, access, task)) throw notYours(access);
    if (task.projectId) throw conflict("This task is already in a project");
    if (task.archivedAt) throw conflict("This task is archived. Restore it first.");
    const target = await lockProject(tx, move.projectId);
    if (!canEditProject(who, target.access)) {
      throw forbidden("Only the project's owner, members and admins add tasks");
    }
    await checkAiLimit(tx, who);
    await tx
      .update(projectTasks)
      .set({ projectId: move.projectId, updatedAt: sql`now()` })
      .where(eq(projectTasks.id, taskId));
    await recordEvent(tx, who, {
      projectId: move.projectId,
      taskId,
      action: "task.moved",
      changes: { projectId: { from: null, to: move.projectId } },
    });
    return { changed: true };
  });
}

/** Everyone who sees a task may comment on it while it is not archived. */
export async function addComment(db: DbOrTx, who: Changer, taskId: string, input: CommentInput) {
  return db.transaction(async (tx) => {
    const [task] = await tx
      .select({
        projectId: projectTasks.projectId,
        assigneeId: projectTasks.assigneeId,
        createdBy: projectTasks.createdBy,
        archivedAt: projectTasks.archivedAt,
      })
      .from(projectTasks)
      .where(eq(projectTasks.id, taskId))
      .for("share");
    if (!task || !canSeeTask(who, task)) throw notFound("This task does not exist");
    if (task.archivedAt) throw conflict("This task is archived. Restore it first.");
    await checkAiLimit(tx, who);
    const [comment] = await tx
      .insert(projectComments)
      .values({ taskId, authorId: who.personId, app: who.app, text: input.text })
      .returning({ id: projectComments.id });
    await recordEvent(tx, who, {
      projectId: task.projectId,
      taskId,
      commentId: comment!.id,
      action: "comment.added",
    });
    return { id: comment!.id };
  });
}

/**
 * Reverts one change (rules.ts, `undoPlan`) with a new change that names
 * it. Whoever may change the task may undo, in the Hub.
 */
export async function undoEvent(db: DbOrTx, who: Changer, eventId: string) {
  return db.transaction(async (tx) => {
    const [event] = await tx.select().from(projectEvents).where(eq(projectEvents.id, eventId)).for("update");
    if (!event?.taskId) throw notFound("This change cannot be undone");
    const { task, access } = await lockTask(tx, who, event.taskId);
    if (!canEditTask(who, access, task)) throw notYours(access);
    const [undone] = await tx
      .select({ id: projectEvents.id })
      .from(projectEvents)
      .where(eq(projectEvents.undoes, eventId));
    const [comment] = event.commentId
      ? await tx
          .select({ hiddenAt: projectComments.hiddenAt })
          .from(projectComments)
          .where(eq(projectComments.id, event.commentId))
          .for("update")
      : [];
    const plan = undoPlan(
      { action: event.action, changes: event.changes, undone: Boolean(undone) },
      {
        task: { archived: Boolean(task.archivedAt), values: taskFields(task) },
        comment: comment ? { hidden: Boolean(comment.hiddenAt) } : null,
      },
    );
    if ("refused" in plan) throw conflict(plan.refused, "cannot_undo");
    const base = { projectId: task.projectId, taskId: task.id, undoes: eventId };
    switch (plan.kind) {
      case "archive":
      case "restore": {
        const archived = plan.kind === "archive";
        await tx
          .update(projectTasks)
          .set({ archivedAt: archived ? sql`now()` : null, updatedAt: sql`now()` })
          .where(eq(projectTasks.id, task.id));
        await recordEvent(tx, who, { ...base, action: archived ? "task.archived" : "task.restored" });
        break;
      }
      case "hide_comment":
        await tx
          .update(projectComments)
          .set({ hiddenAt: sql`now()` })
          .where(eq(projectComments.id, event.commentId!));
        await recordEvent(tx, who, { ...base, commentId: event.commentId!, action: "comment.hidden" });
        break;
      case "set_fields": {
        const fields = Object.fromEntries(
          Object.entries(plan.fields).filter(([key]) => TASK_FIELDS.has(key)),
        );
        const changes = changesOf(taskFields(task), fields);
        await tx
          .update(projectTasks)
          .set({ ...fields, updatedAt: sql`now()` })
          .where(eq(projectTasks.id, task.id));
        await recordEvent(tx, who, { ...base, action: "task.updated", changes });
        break;
      }
    }
  });
}
