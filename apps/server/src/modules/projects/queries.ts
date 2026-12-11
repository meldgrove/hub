import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
  FieldChange,
  HistoryEvent,
  PersonRef,
  ProjectDetail,
  ProjectListQuery,
  ProjectOptions,
  ProjectSummary,
  TaskDetail,
  TaskListQuery,
  TaskSummary,
} from "@hub/shared/api/projects";
import type { DbOrTx } from "../../db/client";
import { teams, users } from "../../db/schema";
import { canEditProject, canEditTask, undoPlan, type ProjectAccess } from "./rules";
import { projectComments, projectEvents, projectMembers, projects, projectTasks } from "./schema";

/** What projects and tasks look like to a viewer: lists, details and history. */

export type Viewer = { personId: string; isAdmin: boolean };

const personName = (table: { name: AnyColumn; email: AnyColumn }) =>
  sql<string>`coalesce(nullif(trim(${table.name}), ''), ${table.email})`;
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (character) => `\\${character}`);
const iso = (value: Date) => value.toISOString();

/** People with access and every team, for the forms and filters. */
export async function projectOptions(db: DbOrTx): Promise<ProjectOptions> {
  const [people, teamRows] = await Promise.all([
    db
      .select({ id: users.id, name: personName(users) })
      .from(users)
      .where(isNotNull(users.role))
      .orderBy(asc(personName(users))),
    db
      .select({ id: teams.id, name: teams.name, active: teams.isActive })
      .from(teams)
      .orderBy(asc(teams.name)),
  ]);
  return { people, teams: teamRows };
}

const owner = alias(users, "owner");
const assignee = alias(users, "assignee");

const openTasks =
  sql<number>`(select count(*) from ${projectTasks} where ${projectTasks.projectId} = ${projects.id} and ${projectTasks.archivedAt} is null and ${projectTasks.status} <> 'done')`.mapWith(
    Number,
  );
const doneTasks =
  sql<number>`(select count(*) from ${projectTasks} where ${projectTasks.projectId} = ${projects.id} and ${projectTasks.archivedAt} is null and ${projectTasks.status} = 'done')`.mapWith(
    Number,
  );

function projectSummaries(db: DbOrTx) {
  return db
    .select({
      id: projects.id,
      number: projects.number,
      name: projects.name,
      goal: projects.goal,
      status: projects.status,
      ownerId: projects.ownerId,
      ownerName: personName(owner),
      teamId: teams.id,
      teamName: teams.name,
      startDate: projects.startDate,
      deadline: projects.deadline,
      openTasks,
      doneTasks,
      updatedAt: projects.updatedAt,
      instructions: projects.instructions,
      links: projects.links,
      createdAt: projects.createdAt,
    })
    .from(projects)
    .innerJoin(owner, eq(owner.id, projects.ownerId))
    .leftJoin(teams, eq(teams.id, projects.teamId));
}

type SummaryRow = Awaited<ReturnType<ReturnType<typeof projectSummaries>["execute"]>>[number];

const toSummary = (row: SummaryRow): ProjectSummary => ({
  id: row.id,
  number: row.number,
  name: row.name,
  goal: row.goal,
  status: row.status,
  owner: { id: row.ownerId, name: row.ownerName },
  team: row.teamId && row.teamName ? { id: row.teamId, name: row.teamName } : null,
  startDate: row.startDate,
  deadline: row.deadline,
  openTasks: row.openTasks,
  doneTasks: row.doneTasks,
  updatedAt: iso(row.updatedAt),
});

/** Every project, active ones first, then by deadline. */
export async function listProjects(db: DbOrTx, query: ProjectListQuery): Promise<ProjectSummary[]> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(projects.status, query.status));
  if (query.q) {
    const pattern = `%${escapeLike(query.q)}%`;
    conditions.push(or(ilike(projects.name, pattern), ilike(projects.goal, pattern))!);
  }
  const rows = await projectSummaries(db)
    .where(and(...conditions))
    .orderBy(
      sql`case ${projects.status} when 'active' then 0 when 'planned' then 1 when 'paused' then 2 else 3 end`,
      sql`${projects.deadline} asc nulls last`,
      asc(projects.name),
    );
  return rows.map(toSummary);
}

export async function findProject(db: DbOrTx, number: number) {
  const [row] = await db
    .select({ id: projects.id, number: projects.number })
    .from(projects)
    .where(eq(projects.number, number));
  return row;
}

async function membersOf(db: DbOrTx, projectIds: string[]) {
  if (projectIds.length === 0) return new Map<string, PersonRef[]>();
  const rows = await db
    .select({ projectId: projectMembers.projectId, id: users.id, name: personName(users) })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(inArray(projectMembers.projectId, projectIds))
    .orderBy(asc(personName(users)));
  const members = new Map<string, PersonRef[]>();
  for (const row of rows) {
    const list = members.get(row.projectId) ?? [];
    list.push({ id: row.id, name: row.name });
    members.set(row.projectId, list);
  }
  return members;
}

/** Who may change a project: its owner, its members, admins. */
export async function projectAccess(db: DbOrTx, projectId: string): Promise<ProjectAccess | null> {
  const [project] = await db
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) return null;
  const members = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(eq(projectMembers.projectId, projectId));
  return { ownerId: project.ownerId, memberIds: members.map((member) => member.userId) };
}

export async function projectDetail(
  db: DbOrTx,
  viewer: Viewer,
  projectId: string,
): Promise<ProjectDetail | null> {
  const [row] = await projectSummaries(db).where(eq(projects.id, projectId));
  if (!row) return null;
  const members = (await membersOf(db, [projectId])).get(projectId) ?? [];
  return {
    ...toSummary(row),
    instructions: row.instructions,
    links: row.links,
    members,
    createdAt: iso(row.createdAt),
    canEdit: canEditProject(viewer, { ownerId: row.ownerId, memberIds: members.map((m) => m.id) }),
  };
}

const commentCount =
  sql<number>`(select count(*) from ${projectComments} where ${projectComments.taskId} = ${projectTasks.id} and ${projectComments.hiddenAt} is null)`.mapWith(
    Number,
  );

function taskSummaries(db: DbOrTx) {
  return db
    .select({
      id: projectTasks.id,
      number: projectTasks.number,
      title: projectTasks.title,
      description: projectTasks.description,
      status: projectTasks.status,
      priority: projectTasks.priority,
      assigneeId: projectTasks.assigneeId,
      assigneeName: personName(assignee),
      dueDate: projectTasks.dueDate,
      projectId: projectTasks.projectId,
      projectNumber: projects.number,
      projectName: projects.name,
      archivedAt: projectTasks.archivedAt,
      comments: commentCount,
      createdBy: projectTasks.createdBy,
      createdAt: projectTasks.createdAt,
      updatedAt: projectTasks.updatedAt,
    })
    .from(projectTasks)
    .innerJoin(projects, eq(projects.id, projectTasks.projectId))
    .leftJoin(assignee, eq(assignee.id, projectTasks.assigneeId));
}

type TaskRow = Awaited<ReturnType<ReturnType<typeof taskSummaries>["execute"]>>[number];

const toTask = (row: TaskRow): TaskSummary => ({
  id: row.id,
  number: row.number,
  title: row.title,
  status: row.status,
  priority: row.priority,
  assignee: row.assigneeId ? { id: row.assigneeId, name: row.assigneeName } : null,
  dueDate: row.dueDate,
  project: { number: row.projectNumber, name: row.projectName },
  archived: Boolean(row.archivedAt),
  comments: row.comments,
  updatedAt: iso(row.updatedAt),
});

/** Open tasks first (by status), then by priority, due date and number. */
const taskOrder = [
  sql`case ${projectTasks.status} when 'in_progress' then 0 when 'blocked' then 1 when 'todo' then 2 else 3 end`,
  sql`case ${projectTasks.priority} when 'high' then 0 when 'normal' then 1 else 2 end`,
  sql`${projectTasks.dueDate} asc nulls last`,
  asc(projectTasks.number),
];

/** Tasks of one project, or of every project with `projectId` null. */
export async function listTasks(
  db: DbOrTx,
  projectId: string | null,
  query: TaskListQuery,
): Promise<TaskSummary[]> {
  const conditions: SQL[] = projectId ? [eq(projectTasks.projectId, projectId)] : [];
  const status = query.status;
  if (status === "archived") conditions.push(isNotNull(projectTasks.archivedAt));
  else conditions.push(isNull(projectTasks.archivedAt));
  if (status === "open") conditions.push(ne(projectTasks.status, "done"));
  else if (status && status !== "archived") conditions.push(eq(projectTasks.status, status));
  if (query.assignee === "none") conditions.push(isNull(projectTasks.assigneeId));
  else if (query.assignee) conditions.push(eq(projectTasks.assigneeId, query.assignee));
  const rows = await taskSummaries(db)
    .where(and(...conditions))
    .orderBy(...taskOrder);
  return rows.map(toTask);
}

/** A person's open tasks in projects that are not done, the next due first. */
export async function myTasks(db: DbOrTx, personId: string): Promise<TaskSummary[]> {
  const rows = await taskSummaries(db)
    .where(
      and(
        eq(projectTasks.assigneeId, personId),
        isNull(projectTasks.archivedAt),
        ne(projectTasks.status, "done"),
        ne(projects.status, "done"),
      ),
    )
    .orderBy(sql`${projectTasks.dueDate} asc nulls last`, ...taskOrder.slice(1));
  return rows.map(toTask);
}

/**
 * The open tasks the person created for someone else that have a due date,
 * soonest first: what the person waits for.
 */
export async function tasksWaitingFor(db: DbOrTx, personId: string): Promise<TaskSummary[]> {
  const rows = await taskSummaries(db)
    .where(
      and(
        eq(projectTasks.createdBy, personId),
        isNotNull(projectTasks.assigneeId),
        ne(projectTasks.assigneeId, personId),
        isNotNull(projectTasks.dueDate),
        isNull(projectTasks.archivedAt),
        ne(projectTasks.status, "done"),
        ne(projects.status, "done"),
      ),
    )
    .orderBy(asc(projectTasks.dueDate), ...taskOrder.slice(1));
  return rows.map(toTask);
}

export async function findTask(db: DbOrTx, number: number) {
  const [row] = await db
    .select({ id: projectTasks.id, number: projectTasks.number, projectId: projectTasks.projectId })
    .from(projectTasks)
    .where(eq(projectTasks.number, number));
  return row;
}

/** The fields undo compares, as stored. */
const undoValues = (row: {
  title: string;
  description: string;
  status: string;
  priority: string;
  assigneeId: string | null;
  dueDate: string | null;
}) => ({
  title: row.title,
  description: row.description,
  status: row.status,
  priority: row.priority,
  assigneeId: row.assigneeId,
  dueDate: row.dueDate,
});

export async function taskDetail(db: DbOrTx, viewer: Viewer, taskId: string): Promise<TaskDetail | null> {
  const [row] = await taskSummaries(db).where(eq(projectTasks.id, taskId));
  if (!row) return null;
  const access = (await projectAccess(db, row.projectId))!;
  const [creator] = await db
    .select({ id: users.id, name: personName(users) })
    .from(users)
    .where(eq(users.id, row.createdBy));
  const author = alias(users, "author");
  const comments = await db
    .select({
      id: projectComments.id,
      authorId: projectComments.authorId,
      authorName: personName(author),
      app: projectComments.app,
      text: projectComments.text,
      createdAt: projectComments.createdAt,
    })
    .from(projectComments)
    .innerJoin(author, eq(author.id, projectComments.authorId))
    .where(and(eq(projectComments.taskId, taskId), isNull(projectComments.hiddenAt)))
    .orderBy(asc(projectComments.createdAt));
  return {
    ...toTask(row),
    description: row.description,
    createdBy: creator!,
    createdAt: iso(row.createdAt),
    canEdit: canEditTask(viewer, access, row),
    commentList: comments.map((comment) => ({
      id: comment.id,
      author: { id: comment.authorId, name: comment.authorName },
      app: comment.app,
      text: comment.text,
      createdAt: iso(comment.createdAt),
    })),
    history: await history(db, viewer, eq(projectEvents.taskId, taskId)),
  };
}

export async function projectHistory(db: DbOrTx, viewer: Viewer, projectId: string, limit = 200) {
  return history(db, viewer, eq(projectEvents.projectId, projectId), limit);
}

/** Longest text a change shows; the full text is in the task. */
const SHOWN_TEXT = 200;
const PEOPLE_FIELDS: Record<string, string> = {
  assigneeId: "assignee",
  ownerId: "owner",
  memberIds: "members",
};
/** The order changes are shown in (the database keeps no order). */
const FIELD_ORDER = [
  "name",
  "title",
  "goal",
  "description",
  "status",
  "priority",
  "ownerId",
  "assigneeId",
  "memberIds",
  "teamId",
  "startDate",
  "deadline",
  "dueDate",
  "instructions",
  "links",
];
const fieldRank = (field: string) => {
  const rank = FIELD_ORDER.indexOf(field);
  return rank === -1 ? FIELD_ORDER.length : rank;
};

/** The changes matching `where`, newest first, with what the viewer may undo. */
async function history(db: DbOrTx, viewer: Viewer, where: SQL, limit = 200): Promise<HistoryEvent[]> {
  const actor = alias(users, "actor");
  const undo = alias(projectEvents, "undo");
  const rows = await db
    .select({
      id: projectEvents.id,
      at: projectEvents.createdAt,
      actorId: projectEvents.actorId,
      actorName: personName(actor),
      app: projectEvents.app,
      action: projectEvents.action,
      changes: projectEvents.changes,
      undoes: projectEvents.undoes,
      undoneBy: undo.id,
      projectId: projectEvents.projectId,
      taskId: projectEvents.taskId,
      commentId: projectEvents.commentId,
      task: {
        number: projectTasks.number,
        title: projectTasks.title,
        description: projectTasks.description,
        status: projectTasks.status,
        priority: projectTasks.priority,
        assigneeId: projectTasks.assigneeId,
        dueDate: projectTasks.dueDate,
        archivedAt: projectTasks.archivedAt,
      },
      commentHiddenAt: projectComments.hiddenAt,
    })
    .from(projectEvents)
    .innerJoin(actor, eq(actor.id, projectEvents.actorId))
    .leftJoin(undo, eq(undo.undoes, projectEvents.id))
    .leftJoin(projectTasks, eq(projectTasks.id, projectEvents.taskId))
    .leftJoin(projectComments, eq(projectComments.id, projectEvents.commentId))
    .where(where)
    .orderBy(desc(projectEvents.createdAt), desc(projectEvents.id))
    .limit(limit);

  // Names of the people and teams the changes name.
  const personIds = new Set<string>();
  const teamIds = new Set<string>();
  for (const row of rows) {
    for (const [field, change] of Object.entries(row.changes)) {
      for (const value of [change.from, change.to].flat()) {
        if (typeof value !== "string") continue;
        if (field in PEOPLE_FIELDS) personIds.add(value);
        if (field === "teamId") teamIds.add(value);
      }
    }
  }
  const [people, teamRows] = await Promise.all([
    personIds.size > 0
      ? db
          .select({ id: users.id, name: personName(users) })
          .from(users)
          .where(inArray(users.id, [...personIds]))
      : [],
    teamIds.size > 0
      ? db
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(inArray(teams.id, [...teamIds]))
      : [],
  ]);
  const names = new Map([...people, ...teamRows].map((row) => [row.id, row.name]));
  const shown = (field: string, value: unknown): string | null => {
    if (value === null || value === undefined || value === "") return null;
    if (Array.isArray(value)) {
      // Members by name (their ids are in no useful order); links as given.
      const items =
        field === "memberIds"
          ? value.map((item) => names.get(String(item)) ?? "?").sort((a, b) => a.localeCompare(b))
          : value.map(String);
      return items.length > 0 ? items.join(", ") : null;
    }
    if (field in PEOPLE_FIELDS || field === "teamId") return names.get(String(value)) ?? "?";
    const text = String(value);
    return text.length > SHOWN_TEXT ? `${text.slice(0, SHOWN_TEXT - 1)}…` : text;
  };

  const accessCache = new Map<string, ProjectAccess | null>();
  const accessOf = async (projectId: string) => {
    if (!accessCache.has(projectId)) accessCache.set(projectId, await projectAccess(db, projectId));
    return accessCache.get(projectId)!;
  };

  const events: HistoryEvent[] = [];
  for (const row of rows) {
    const ordered = Object.entries(row.changes).sort(([a], [b]) => fieldRank(a) - fieldRank(b));
    const changes: FieldChange[] = ordered.map(([field, change]) => ({
      field: PEOPLE_FIELDS[field] ?? (field === "teamId" ? "team" : field),
      from: shown(field, change.from),
      to: shown(field, change.to),
    }));
    let canUndo = false;
    if (row.task?.number !== undefined && row.task.number !== null && row.taskId) {
      const access = await accessOf(row.projectId);
      const plan = undoPlan(
        { action: row.action, changes: row.changes, undone: Boolean(row.undoneBy) },
        {
          task: { archived: Boolean(row.task.archivedAt), values: undoValues(row.task) },
          comment: row.commentId ? { hidden: Boolean(row.commentHiddenAt) } : null,
        },
      );
      canUndo = Boolean(access) && canEditTask(viewer, access!, row.task) && !("refused" in plan);
    }
    events.push({
      id: row.id,
      at: iso(row.at),
      actor: { id: row.actorId, name: row.actorName },
      app: row.app,
      action: row.action,
      task: row.task?.number ? { number: row.task.number, title: row.task.title } : null,
      changes,
      isUndo: Boolean(row.undoes),
      undone: Boolean(row.undoneBy),
      canUndo,
    });
  }
  return events;
}
