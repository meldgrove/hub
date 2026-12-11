import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bot, MessageSquare, Undo2 } from "lucide-react";
import { toast } from "sonner";
import {
  formatProjectRef,
  formatTaskRef,
  type FieldChange,
  type HistoryEvent,
  type ProjectStatus,
  type TaskPriority,
  type TaskStatus,
  type TaskSummary,
} from "@hub/shared/api/projects";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Spinner } from "@/ui/components/spinner";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useProjectAction } from "./api";
import { messages } from "./messages";

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const t = useT(messages);
  return (
    <Badge variant={status === "active" ? "default" : status === "done" ? "secondary" : "outline"}>
      {t(`project_${status}`)}
    </Badge>
  );
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const t = useT(messages);
  return (
    <Badge
      variant={status === "blocked" ? "destructive" : status === "done" ? "secondary" : "outline"}
      className={status === "in_progress" ? "border-primary text-primary" : undefined}
    >
      {t(`task_${status}`)}
    </Badge>
  );
}

/** High and low priority; normal shows nothing. */
export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const t = useT(messages);
  if (priority === "normal") return null;
  return <Badge variant={priority === "high" ? "default" : "outline"}>{t(`priority_${priority}`)}</Badge>;
}

/** P-3 Name, as a link to the project. */
export function ProjectLink(props: { number: number; name: string; className?: string }) {
  const ref = formatProjectRef(props.number);
  return (
    <Link
      to="/projects/$ref"
      params={{ ref }}
      className={props.className ?? "font-medium underline-offset-4 hover:underline"}
    >
      <span className="text-muted-foreground font-mono text-xs">{ref}</span> {props.name}
    </Link>
  );
}

/** T-12 Title, as a link to the task. */
export function TaskLink(props: { number: number; title: string; className?: string; draggable?: boolean }) {
  const ref = formatTaskRef(props.number);
  return (
    <Link
      to="/projects/tasks/$ref"
      params={{ ref }}
      draggable={props.draggable}
      className={props.className ?? "font-medium underline-offset-4 hover:underline"}
    >
      <span className="text-muted-foreground font-mono text-xs">{ref}</span> {props.title}
    </Link>
  );
}

/** A task's project (optional), assignee, due date (red when overdue) and comments. */
export function TaskMeta(props: { task: TaskSummary; showProject?: boolean; today: string }) {
  const t = useT(messages);
  const format = useFormatter();
  const { task } = props;
  const overdue = task.dueDate !== null && task.status !== "done" && task.dueDate < props.today;
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
      {props.showProject ? <span>{task.project?.name ?? t("inbox")}</span> : null}
      <span>{task.assignee?.name ?? t("nobody")}</span>
      {task.dueDate ? (
        <span className={overdue ? "text-destructive font-medium" : undefined}>
          {t(overdue ? "overdue" : "due", { date: format.date(task.dueDate) })}
        </span>
      ) : null}
      {task.comments > 0 ? (
        <span className="inline-flex items-center gap-1" title={t("commentsCount", { count: task.comments })}>
          <MessageSquare className="size-3" aria-hidden />
          {task.comments}
        </span>
      ) : null}
    </div>
  );
}

/** A task in a list: title, status, priority, assignee, due date and comments. */
export function TaskRow(props: { task: TaskSummary; showProject?: boolean; today: string }) {
  const { task } = props;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
      <div className="grid min-w-0 gap-0.5">
        <TaskLink
          number={task.number}
          title={task.title}
          className="truncate text-sm font-medium hover:underline"
        />
        <TaskMeta task={task} showProject={props.showProject} today={props.today} />
      </div>
      <div className="flex items-center gap-2">
        <PriorityBadge priority={task.priority} />
        <TaskStatusBadge status={task.status} />
      </div>
    </div>
  );
}

/** Today in the person's browser, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function ChangeValue({ field, value }: { field: string; value: string | null }) {
  const t = useT(messages);
  const format = useFormatter();
  if (value === null) return <span className="text-muted-foreground">{t("empty")}</span>;
  if (field === "status" && ["todo", "in_progress", "blocked", "done"].includes(value))
    return <>{t(`task_${value as TaskStatus}`)}</>;
  if (field === "status" && ["planned", "active", "paused"].includes(value))
    return <>{t(`project_${value as ProjectStatus}`)}</>;
  if (field === "priority") return <>{t(`priority_${value as TaskPriority}`)}</>;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return <>{format.date(value)}</>;
  return <>{value}</>;
}

const FIELDS = [
  "name",
  "title",
  "goal",
  "description",
  "status",
  "priority",
  "owner",
  "assignee",
  "members",
  "team",
  "project",
  "startDate",
  "deadline",
  "dueDate",
  "instructions",
  "links",
] as const;

function ChangeLine({ change }: { change: FieldChange }) {
  const t = useT(messages);
  const field = FIELDS.find((known) => known === change.field);
  return (
    <li className="text-sm">
      <span className="text-muted-foreground">{field ? t(`field_${field}`) : change.field}: </span>
      <ChangeValue field={change.field} value={change.from} /> →{" "}
      <ChangeValue field={change.field} value={change.to} />
    </li>
  );
}

/** Who made a change: a person, or their AI app for them. */
export function ByLine(props: { name: string | null; app: string | null }) {
  const t = useT(messages);
  if (!props.app) return <span className="font-medium">{props.name ?? "?"}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Bot className="text-primary size-4" aria-hidden />
      <span className="font-medium">{t("byAi", { name: props.name ?? "?", app: props.app })}</span>
    </span>
  );
}

function UndoButton({ event }: { event: HistoryEvent }) {
  const t = useT(messages);
  const act = useProjectAction();
  const [pending, setPending] = useState(false);
  const undo = async () => {
    setPending(true);
    try {
      await act("post", `/changes/${event.id}/undo`);
      toast.success(t("undone"));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => void undo()}>
      {pending ? <Spinner /> : <Undo2 />}
      {t("undo")}
    </Button>
  );
}

/** Every change, newest first, with Undo where the viewer can revert it. */
export function HistoryList(props: { events: HistoryEvent[]; showTask?: boolean }) {
  const t = useT(messages);
  const format = useFormatter();
  if (props.events.length === 0) return <p className="text-muted-foreground text-sm">{t("noHistory")}</p>;
  return (
    <ol className="grid gap-3" aria-label={t("history")}>
      {props.events.map((event) => (
        <li
          key={event.id}
          className="flex flex-wrap items-start justify-between gap-2 border-b pb-3 last:border-0"
        >
          <div className="grid min-w-0 gap-1">
            <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
              <ByLine name={event.actor?.name ?? null} app={event.app} />
              <span>{t(`action_${event.action.replace(".", "_") as ActionKey}`)}</span>
              {props.showTask && event.task ? (
                <TaskLink number={event.task.number} title={event.task.title} />
              ) : null}
              {event.isUndo ? <Badge variant="outline">{t("anUndo")}</Badge> : null}
              {event.undone ? <Badge variant="secondary">{t("wasUndone")}</Badge> : null}
            </p>
            {event.changes.length > 0 ? (
              <ul className="grid gap-0.5">
                {event.changes.map((change) => (
                  <ChangeLine key={change.field} change={change} />
                ))}
              </ul>
            ) : null}
            <time
              className="text-muted-foreground text-xs"
              dateTime={event.at}
              title={format.dateTime(event.at)}
            >
              {format.relative(event.at)}
            </time>
          </div>
          {event.canUndo ? <UndoButton event={event} /> : null}
        </li>
      ))}
    </ol>
  );
}

type ActionKey =
  | "project_created"
  | "project_updated"
  | "task_created"
  | "task_updated"
  | "task_archived"
  | "task_restored"
  | "task_moved"
  | "comment_added"
  | "comment_hidden";
