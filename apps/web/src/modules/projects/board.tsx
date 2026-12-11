import { useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import { toast } from "sonner";
import {
  formatProjectRef,
  formatTaskRef,
  TASK_STATUSES,
  type ProjectDetail,
  type TaskList,
  type TaskStatus,
  type TaskSummary,
} from "@hub/shared/api/projects";
import { Button } from "@/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/ui/components/dropdown-menu";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { cn } from "@/ui/lib/utils";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { projectKeys, useProjectAction, useProjectTasks } from "./api";
import { messages } from "./messages";
import { PriorityBadge, TaskLink, TaskMeta, today } from "./parts";

/**
 * A project's tasks as a board: a column per status. People who may change
 * a task drag its card to another column, or move it with the card's menu
 * (keyboard, touch). Each move is a status change in the history, which
 * they can undo.
 */
export function TaskBoard(props: { project: ProjectDetail; assignee?: string }) {
  const t = useT(messages);
  const me = useMe();
  const client = useQueryClient();
  const act = useProjectAction();
  const ref = formatProjectRef(props.project.number);
  const query = { assignee: props.assignee };
  const tasks = useProjectTasks(ref, query);
  const [dragged, setDragged] = useState<TaskSummary | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const day = today();

  const canMove = (task: TaskSummary) => props.project.canEdit || task.assignee?.id === me.id;

  const move = async (task: TaskSummary, status: TaskStatus) => {
    if (task.status === status) return;
    const key = projectKeys.tasks(ref, query);
    const setStatus = (to: TaskStatus) =>
      client.setQueryData<TaskList>(key, (data) =>
        data
          ? { items: data.items.map((item) => (item.id === task.id ? { ...item, status: to } : item)) }
          : data,
      );
    await client.cancelQueries({ queryKey: key });
    setStatus(status);
    try {
      await act("patch", `/tasks/${formatTaskRef(task.number)}`, { status });
      toast.success(t("movedTo", { ref: formatTaskRef(task.number), status: t(`task_${status}`) }));
    } catch (error) {
      // Put back only this card (other moves may have finished since), then load what the Hub has.
      setStatus(task.status);
      void client.invalidateQueries({ queryKey: key });
      toast.error(errorMessage(error));
    }
  };

  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };

  if (tasks.isPending) return <LoadingState />;
  if (tasks.isError) return <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />;

  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-2">
      <div className="grid min-w-[56rem] grid-cols-4 gap-3">
        {TASK_STATUSES.map((status) => {
          const cards = tasks.data.items.filter((task) => task.status === status);
          const target = dragged !== null && dragged.status !== status;
          const label = t(`task_${status}`);
          return (
            <section
              key={status}
              aria-label={label}
              className={cn(
                "bg-muted/50 flex min-h-40 flex-col gap-2 rounded-lg p-2 transition-colors",
                over === status && "ring-primary bg-primary/5 ring-2",
              )}
              onDragOver={(event: DragEvent) => {
                if (!target) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setOver(status);
              }}
              onDragLeave={(event: DragEvent) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(event: DragEvent) => {
                event.preventDefault();
                const task = dragged;
                endDrag();
                if (task) void move(task, status);
              }}
            >
              <div className="flex items-center justify-between px-1 pt-1">
                <h3 className="text-sm font-medium">{label}</h3>
                <span className="text-muted-foreground text-xs tabular-nums">{cards.length}</span>
              </div>
              {cards.length === 0 ? (
                <p className="text-muted-foreground px-1 py-6 text-center text-xs">{t("noTasksInColumn")}</p>
              ) : (
                <ul className="grid gap-2">
                  {cards.map((task) => {
                    const movable = canMove(task);
                    return (
                      <li
                        key={task.id}
                        draggable={movable}
                        onDragStart={(event: DragEvent) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", formatTaskRef(task.number));
                          setDragged(task);
                        }}
                        onDragEnd={endDrag}
                        className={cn(
                          "bg-card grid gap-2 rounded-md border p-3 shadow-xs",
                          movable && "cursor-grab active:cursor-grabbing",
                          dragged?.id === task.id && "opacity-50",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <TaskLink
                            number={task.number}
                            title={task.title}
                            draggable={false}
                            className="min-w-0 text-sm font-medium break-words hover:underline"
                          />
                          {movable ? <MoveMenu task={task} onMove={(next) => void move(task, next)} /> : null}
                        </div>
                        <TaskMeta task={task} today={day} />
                        {task.priority === "normal" ? null : (
                          <div>
                            <PriorityBadge priority={task.priority} />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Moves a card without dragging it: for the keyboard and touch screens. */
function MoveMenu(props: { task: TaskSummary; onMove: (status: TaskStatus) => void }) {
  const t = useT(messages);
  const ref = formatTaskRef(props.task.number);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className="-mt-0.5 -mr-1 shrink-0"
          aria-label={t("moveTask", { ref })}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("moveTo")}</DropdownMenuLabel>
        {TASK_STATUSES.filter((status) => status !== props.task.status).map((status) => (
          <DropdownMenuItem key={status} onSelect={() => props.onMove(status)}>
            {t(`task_${status}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
