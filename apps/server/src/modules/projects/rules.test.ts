import { describe, expect, it } from "vitest";
import { AI_CHANGES_PER_HOUR } from "@hub/shared/api/projects";
import {
  canEditProject,
  canEditTask,
  canSeeTask,
  changesOf,
  isOpenTask,
  undoPlan,
  withinAiLimit,
  type UndoState,
} from "./rules";

const project = { ownerId: "owner", memberIds: ["member"] };
const person = (personId: string, isAdmin = false) => ({ personId, isAdmin });

describe("who may change a project", () => {
  it("lets its owner, its members and admins change it, nobody else", () => {
    expect(canEditProject(person("owner"), project)).toBe(true);
    expect(canEditProject(person("member"), project)).toBe(true);
    expect(canEditProject(person("someone", true), project)).toBe(true);
    expect(canEditProject(person("someone"), project)).toBe(false);
  });

  it("also lets a task's assignee change that task", () => {
    const by = { createdBy: "creator" };
    expect(canEditTask(person("someone"), project, { assigneeId: "someone", ...by })).toBe(true);
    expect(canEditTask(person("someone"), project, { assigneeId: "other", ...by })).toBe(false);
    expect(canEditTask(person("member"), project, { assigneeId: null, ...by })).toBe(true);
  });
});

describe("open tasks", () => {
  const task = { status: "in_progress", archived: false, projectStatus: "active" };

  it("are not done, not archived, and in the inbox or a project that is not done", () => {
    expect(isOpenTask(task)).toBe(true);
    expect(isOpenTask({ ...task, projectStatus: null })).toBe(true);
    expect(isOpenTask({ ...task, status: "done" })).toBe(false);
    expect(isOpenTask({ ...task, archived: true })).toBe(false);
    expect(isOpenTask({ ...task, projectStatus: "done" })).toBe(false);
  });
});

describe("the inbox (tasks without a project)", () => {
  const inbox = { projectId: null, assigneeId: "assignee", createdBy: "creator" };

  it("shows a task in the inbox only to its assignee and creator, not even to admins", () => {
    expect(canSeeTask(person("assignee"), inbox)).toBe(true);
    expect(canSeeTask(person("creator"), inbox)).toBe(true);
    expect(canSeeTask(person("someone", true), inbox)).toBe(false);
    expect(canSeeTask(person("someone"), { ...inbox, projectId: "project" })).toBe(true);
  });

  it("lets only its assignee and creator change it", () => {
    expect(canEditTask(person("assignee"), null, inbox)).toBe(true);
    expect(canEditTask(person("creator"), null, inbox)).toBe(true);
    expect(canEditTask(person("someone", true), null, inbox)).toBe(false);
  });
});

describe("the limit for AI apps", () => {
  it("allows changes up to the limit per hour", () => {
    expect(withinAiLimit(0)).toBe(true);
    expect(withinAiLimit(AI_CHANGES_PER_HOUR - 1)).toBe(true);
    expect(withinAiLimit(AI_CHANGES_PER_HOUR)).toBe(false);
  });
});

describe("changesOf", () => {
  it("returns only the fields that differ, with both values", () => {
    expect(
      changesOf(
        { title: "A", status: "todo", assigneeId: null as string | null, memberIds: ["a"] },
        { title: "A", status: "done", assigneeId: undefined, memberIds: ["a", "b"] },
      ),
    ).toEqual({ status: { from: "todo", to: "done" }, memberIds: { from: ["a"], to: ["a", "b"] } });
  });
});

const task = (values: Record<string, unknown>, archived = false): UndoState => ({
  task: { archived, values: { title: "Plan", status: "todo", assigneeId: null, ...values } },
  comment: null,
});

describe("undoing a change", () => {
  it("puts changed fields back while nobody changed them since", () => {
    const event = {
      action: "task.updated" as const,
      changes: { status: { from: "todo", to: "done" } },
      undone: false,
    };
    expect(undoPlan(event, task({ status: "done" }))).toEqual({
      kind: "set_fields",
      fields: { status: "todo" },
    });
    expect(undoPlan(event, task({ status: "blocked" }))).toEqual({
      refused: "The task changed since. Change it by hand.",
    });
    expect(undoPlan(event, task({ status: "done" }, true))).toEqual({ refused: "Restore the task first" });
    expect(undoPlan({ ...event, undone: true }, task({ status: "done" }))).toEqual({
      refused: "This change was already undone",
    });
  });

  it("archives a new task and restores an archived one", () => {
    const created = { action: "task.created" as const, changes: {}, undone: false };
    expect(undoPlan(created, task({}))).toEqual({ kind: "archive" });
    expect(undoPlan(created, task({}, true))).toEqual({ refused: "The task is already archived" });
    const archived = { action: "task.archived" as const, changes: {}, undone: false };
    expect(undoPlan(archived, task({}, true))).toEqual({ kind: "restore" });
    expect(undoPlan(archived, task({}))).toEqual({ refused: "The task is not archived" });
  });

  it("hides a comment once", () => {
    const added = { action: "comment.added" as const, changes: {}, undone: false };
    expect(undoPlan(added, { ...task({}), comment: { hidden: false } })).toEqual({ kind: "hide_comment" });
    expect(undoPlan(added, { ...task({}), comment: { hidden: true } })).toEqual({
      refused: "The comment is already hidden",
    });
  });

  it("does not undo changes to projects", () => {
    const event = {
      action: "project.updated" as const,
      changes: { name: { from: "A", to: "B" } },
      undone: false,
    };
    expect(undoPlan(event, { task: null, comment: null })).toEqual({
      refused: "This change cannot be undone",
    });
  });
});
