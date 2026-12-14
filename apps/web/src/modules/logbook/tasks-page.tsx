import { CheckCircle2 } from "lucide-react";
import type { AgendaItem } from "@hub/shared/api/agenda";
import { TASK_KINDS, type Task } from "@hub/shared/api/proposals";
import { Badge } from "@meldgrove/ui/badge";
import { Card, CardContent } from "@meldgrove/ui/card";
import { EmptyState, ErrorState, LoadingState } from "@meldgrove/ui/states";
import { useQuietDay } from "@/app/quiet-mode";
import { TasksSection } from "@/components/tasks-section";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useTasks } from "./api";
import { messages } from "./messages";
import { EntryLink } from "./parts";

function TaskLabel({ task }: { task: Pick<Task, "kind" | "count"> }) {
  const t = useT(messages);
  if (task.kind === "questions" || task.kind === "objections" || task.kind === "go")
    return <>{t(`task_${task.kind}`, { count: task.count ?? 0 })}</>;
  return <>{t(`task_${task.kind}`)}</>;
}

const isTaskKind = (value: string | null): value is Task["kind"] => TASK_KINDS.some((kind) => kind === value);

/** A step's first line in the agenda: what it asks, and of which proposal. */
export function StepTitle({ item }: { item: AgendaItem }) {
  if (!isTaskKind(item.action)) return <>{item.title}</>;
  return (
    <>
      <TaskLabel task={{ kind: item.action, count: item.count }} />: {item.title}
    </>
  );
}

/** The Logbook's section on My tasks: proposals waiting for the person. */
export function LogbookTasks() {
  const t = useT(messages);
  const format = useFormatter();
  const tasks = useTasks();
  const quietDay = useQuietDay();
  const items = tasks.data?.items.filter((task) => !quietDay || (task.due && task.due <= quietDay)) ?? [];
  if (quietDay && tasks.isSuccess && !items.length) return null;
  return (
    <TasksSection title={t("title")}>
      {tasks.isPending ? (
        <LoadingState />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={<CheckCircle2 />} title={t("noTasks")} description={t("noTasksHint")} />
      ) : (
        <ul className="grid gap-2">
          {items.map((task) => (
            <li key={task.key}>
              <Card className="py-3">
                <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4">
                  <div className="grid min-w-0 gap-0.5">
                    <span className="text-sm font-medium">
                      <TaskLabel task={task} />
                    </span>
                    <EntryLink
                      number={task.number}
                      title={task.title}
                      className="text-muted-foreground truncate text-sm hover:underline"
                    />
                  </div>
                  {task.due ? (
                    <Badge variant="outline">{t("due", { date: format.date(task.due) })}</Badge>
                  ) : null}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </TasksSection>
  );
}
