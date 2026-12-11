import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { formatProjectRef, formatTaskRef } from "@hub/shared/api/projects";
import type { DbOrTx } from "../../db/client";
import { teams, users } from "../../db/schema";
import type { KnowledgeSource } from "../../knowledge/source";
import { parseKey, projectKey, taskKey } from "./keys";
import { projectComments, projects, projectTasks } from "./schema";

const name = (row: { name: string; email: string } | null) => (row ? row.name.trim() || row.email : null);

/**
 * Projects and tasks in the shared index, as every member sees them; a task
 * in the inbox only for its assignee and creator. An archived task leaves
 * it. Every change records an event, which queues the project or task
 * (`commands.ts`).
 */
export const projectsKnowledge: KnowledgeSource = {
  version: 1,

  async document(db: DbOrTx, key: string) {
    const parsed = parseKey(key);
    if (!parsed) return null;
    if (parsed.kind === "project") {
      const owner = alias(users, "owner");
      const [row] = await db
        .select({ project: projects, owner: { name: owner.name, email: owner.email }, team: teams.name })
        .from(projects)
        .innerJoin(owner, eq(owner.id, projects.ownerId))
        .leftJoin(teams, eq(teams.id, projects.teamId))
        .where(eq(projects.id, parsed.id));
      if (!row) return null;
      const { project } = row;
      const ref = formatProjectRef(project.number);
      return {
        type: "project",
        ref,
        title: project.name,
        path: `/projects/${ref}`,
        summary: project.goal.slice(0, 280),
        body: [project.goal, project.instructions, ...project.links].filter(Boolean).join("\n\n"),
        status: project.status,
        date: project.updatedAt,
        metadata: {
          owner: name(row.owner),
          team: row.team,
          ...(project.deadline ? { deadline: project.deadline } : {}),
        },
        // Every member sees every project.
        readers: "everyone",
      };
    }
    const assignee = alias(users, "assignee");
    const [row] = await db
      .select({
        task: projectTasks,
        project: { number: projects.number, name: projects.name },
        assignee: { name: assignee.name, email: assignee.email },
      })
      .from(projectTasks)
      .leftJoin(projects, eq(projects.id, projectTasks.projectId))
      .leftJoin(assignee, eq(assignee.id, projectTasks.assigneeId))
      .where(and(eq(projectTasks.id, parsed.id), isNull(projectTasks.archivedAt)));
    if (!row) return null;
    const { task } = row;
    const comments = await db
      .select({ text: projectComments.text })
      .from(projectComments)
      .where(and(eq(projectComments.taskId, task.id), isNull(projectComments.hiddenAt)))
      .orderBy(projectComments.createdAt);
    const ref = formatTaskRef(task.number);
    const project = row.project?.number ? row.project : null;
    return {
      type: "task",
      ref,
      title: task.title,
      path: `/projects/tasks/${ref}`,
      summary: project
        ? `Task in ${project.name} (${formatProjectRef(project.number)})`
        : "Task in the inbox (no project)",
      body: [task.description, ...comments.map((comment) => comment.text)].filter(Boolean).join("\n\n"),
      status: task.status,
      date: task.updatedAt,
      metadata: {
        project: project?.name ?? null,
        assignee: name(row.assignee),
        priority: task.priority,
        ...(task.dueDate ? { due: task.dueDate } : {}),
      },
      // A task in the inbox: only its assignee and creator.
      readers: project
        ? "everyone"
        : { teams: [], people: [task.createdBy, ...(task.assigneeId ? [task.assigneeId] : [])] },
    };
  },

  async keys(db: DbOrTx) {
    const [projectRows, taskRows] = await Promise.all([
      db.select({ id: projects.id }).from(projects),
      db.select({ id: projectTasks.id }).from(projectTasks).where(isNull(projectTasks.archivedAt)),
    ]);
    return [...projectRows.map((row) => projectKey(row.id)), ...taskRows.map((row) => taskKey(row.id))];
  },
};
