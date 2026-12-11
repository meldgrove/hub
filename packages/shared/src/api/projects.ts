import { z } from "zod";
import { idList, idSchema, linkList, optionalDate, optionalId, optionalText, requiredText } from "./common";

/*
 * Projects and their tasks (docs/projects.md). Every member sees every
 * project; its owner, its members and admins change it, and the assignee
 * changes their task. A task without a project is in the inbox: only its
 * assignee and the person who created it see and change it. AI apps do the
 * same for their person over MCP.
 */

export const NAME_MAX = 120;
export const GOAL_MAX = 5_000;
export const INSTRUCTIONS_MAX = 10_000;
export const TASK_TITLE_MAX = 200;
export const DESCRIPTION_MAX = 10_000;
export const COMMENT_MAX = 5_000;
export const MEMBERS_MAX = 100;
export const PROJECT_LINKS_MAX = 10;

/** AI apps make at most this many changes (tasks and comments) per person per hour. */
export const AI_CHANGES_PER_HOUR = 50;

export const PROJECT_STATUSES = ["planned", "active", "paused", "done"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["low", "normal", "high"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** Projects are shown as P-<number>, tasks as T-<number>. */
export const formatProjectRef = (number: number) => `P-${number}`;
export const formatTaskRef = (number: number) => `T-${number}`;

function parseRef(prefix: string, value: string): number | undefined {
  const match = new RegExp(`^\\s*(?:${prefix}-?)?(\\d{1,9})\\s*$`, "i").exec(value);
  if (!match?.[1]) return undefined;
  const number = Number(match[1]);
  return number > 0 ? number : undefined;
}

/** "P-3", "p3" or "3"; undefined for anything else. */
export const parseProjectRef = (value: string) => parseRef("p", value);
/** "T-12", "t12" or "12"; undefined for anything else. */
export const parseTaskRef = (value: string) => parseRef("t", value);

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export const projectStatusSchema = z.enum(PROJECT_STATUSES);
export const taskStatusSchema = z.enum(TASK_STATUSES);
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);

export const projectInputSchema = z
  .object({
    name: requiredText(NAME_MAX),
    goal: optionalText(GOAL_MAX),
    status: projectStatusSchema,
    ownerId: idSchema,
    teamId: optionalId,
    memberIds: idList(MEMBERS_MAX),
    startDate: optionalDate,
    deadline: optionalDate,
    /** What an AI app reads first when it works on the project. */
    instructions: optionalText(INSTRUCTIONS_MAX),
    links: linkList(PROJECT_LINKS_MAX),
  })
  .refine((input) => !input.startDate || !input.deadline || input.deadline >= input.startDate, {
    path: ["deadline"],
    message: "The deadline is before the start",
  });
export type ProjectInput = z.infer<typeof projectInputSchema>;

/** A new task. */
export const taskInputSchema = z.object({
  title: requiredText(TASK_TITLE_MAX),
  description: optionalText(DESCRIPTION_MAX),
  status: taskStatusSchema.default("todo"),
  priority: taskPrioritySchema.default("normal"),
  assigneeId: optionalId,
  dueDate: optionalDate,
});
export type TaskInput = z.infer<typeof taskInputSchema>;

const clearable = <T extends z.ZodType>(schema: T) =>
  z
    .preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? null : value),
      schema.nullable(),
    )
    .optional();

/** Changes to a task: only the fields given change; null or "" clears an assignee or due date. */
export const taskUpdateSchema = z.object({
  title: requiredText(TASK_TITLE_MAX).optional(),
  description: z.string().trim().max(DESCRIPTION_MAX).optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  assigneeId: clearable(idSchema),
  dueDate: clearable(z.iso.date()),
});
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

/** Moves a task from the inbox into a project. */
export const taskMoveSchema = z.object({ projectId: idSchema });
export type TaskMove = z.infer<typeof taskMoveSchema>;

export const commentInputSchema = z.object({ text: requiredText(COMMENT_MAX) });
export type CommentInput = z.infer<typeof commentInputSchema>;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export const projectListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: projectStatusSchema.optional(),
});
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;

/** `open`: every status but done. `archived`: tasks taken out of the project. */
export const TASK_FILTERS = ["open", ...TASK_STATUSES, "archived"] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

export const taskListQuerySchema = z.object({
  status: z.enum(TASK_FILTERS).optional(),
  /** A person's ID, or "none" for tasks nobody has. */
  assignee: z.union([idSchema, z.literal("none")]).optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

const personRef = z.object({ id: idSchema, name: z.string() });
export type PersonRef = z.infer<typeof personRef>;

export const projectOptionsSchema = z.object({
  people: z.array(personRef),
  teams: z.array(z.object({ id: idSchema, name: z.string(), active: z.boolean() })),
});
export type ProjectOptions = z.infer<typeof projectOptionsSchema>;

export const projectSummarySchema = z.object({
  id: idSchema,
  number: z.number().int(),
  name: z.string(),
  goal: z.string(),
  status: projectStatusSchema,
  owner: personRef,
  team: z.object({ id: idSchema, name: z.string() }).nullable(),
  startDate: z.string().nullable(),
  deadline: z.string().nullable(),
  openTasks: z.number().int(),
  doneTasks: z.number().int(),
  updatedAt: z.string(),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const projectListSchema = z.object({ items: z.array(projectSummarySchema) });
export type ProjectList = z.infer<typeof projectListSchema>;

export const projectDetailSchema = projectSummarySchema.extend({
  instructions: z.string(),
  links: z.array(z.string()),
  members: z.array(personRef),
  createdAt: z.string(),
  /** Whether the viewer may change the project and its tasks. */
  canEdit: z.boolean(),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const taskSummarySchema = z.object({
  id: idSchema,
  number: z.number().int(),
  title: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  assignee: personRef.nullable(),
  dueDate: z.string().nullable(),
  /** Null for a task in the inbox (no project). */
  project: z.object({ number: z.number().int(), name: z.string() }).nullable(),
  archived: z.boolean(),
  comments: z.number().int(),
  updatedAt: z.string(),
});
export type TaskSummary = z.infer<typeof taskSummarySchema>;

export const taskListSchema = z.object({ items: z.array(taskSummarySchema) });
export type TaskList = z.infer<typeof taskListSchema>;

export const commentSchema = z.object({
  id: idSchema,
  author: personRef,
  /** The AI app that wrote it for its author; null when the person wrote it in the Hub. */
  app: z.string().nullable(),
  text: z.string(),
  createdAt: z.string(),
});
export type Comment = z.infer<typeof commentSchema>;

export const HISTORY_ACTIONS = [
  "project.created",
  "project.updated",
  "task.created",
  "task.updated",
  "task.archived",
  "task.restored",
  "task.moved",
  "comment.added",
  "comment.hidden",
] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];

/** A changed field, as people read it: names for people, texts shortened. */
export const fieldChangeSchema = z.object({
  field: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
});
export type FieldChange = z.infer<typeof fieldChangeSchema>;

export const historyEventSchema = z.object({
  id: idSchema,
  at: z.string(),
  /** Who made the change, or for whom their AI app made it. */
  actor: personRef.nullable(),
  /** The AI app that made it; null for a change in the Hub. */
  app: z.string().nullable(),
  action: z.enum(HISTORY_ACTIONS),
  task: z.object({ number: z.number().int(), title: z.string() }).nullable(),
  changes: z.array(fieldChangeSchema),
  /** Whether this change reverts an earlier one. */
  isUndo: z.boolean(),
  /** Whether a later change reverted this one. */
  undone: z.boolean(),
  /** Whether the viewer can revert it now. */
  canUndo: z.boolean(),
});
export type HistoryEvent = z.infer<typeof historyEventSchema>;

export const historySchema = z.object({ items: z.array(historyEventSchema) });
export type History = z.infer<typeof historySchema>;

export const taskDetailSchema = taskSummarySchema.extend({
  description: z.string(),
  createdBy: personRef,
  createdAt: z.string(),
  /** Whether the viewer may change the task. */
  canEdit: z.boolean(),
  commentList: z.array(commentSchema),
  history: z.array(historyEventSchema),
});
export type TaskDetail = z.infer<typeof taskDetailSchema>;

export const projectRefSchema = z.object({ id: idSchema, number: z.number().int() });
export type ProjectRef = z.infer<typeof projectRefSchema>;
export const taskRefSchema = z.object({ id: idSchema, number: z.number().int() });
export type TaskRef = z.infer<typeof taskRefSchema>;
