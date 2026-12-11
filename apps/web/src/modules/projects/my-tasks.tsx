import { Link } from "@tanstack/react-router";
import { CalendarClock, ListTodo } from "lucide-react";
import { Button } from "@/ui/components/button";
import { Card } from "@/ui/components/card";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { OverviewCard } from "@/components/overview-card";
import { TasksSection } from "@/components/tasks-section";
import { useT } from "@/i18n";
import { useMyProjectTasks } from "./api";
import { messages } from "./messages";
import { TaskRow, today } from "./parts";

/** The projects' section on My tasks: open tasks assigned to the person. */
export function MyProjectTasks() {
  const t = useT(messages);
  const tasks = useMyProjectTasks();
  const day = today();
  return (
    <TasksSection
      title={t("title")}
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/projects">{t("allProjects")}</Link>
        </Button>
      }
    >
      {tasks.isPending ? (
        <LoadingState />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : tasks.data.items.length === 0 ? (
        <EmptyState icon={<ListTodo />} title={t("noOwnTasks")} description={t("noOwnTasksHint")} />
      ) : (
        <Card className="py-0">
          <ul className="divide-y">
            {tasks.data.items.map((task) => (
              <li key={task.id}>
                <TaskRow task={task} showProject today={day} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </TasksSection>
  );
}

/** Days ahead the overview card looks. */
const SOON_DAYS = 7;

/** The overview card: the person's open tasks that are overdue or due within a week. */
export function DueTasksCard() {
  const t = useT(messages);
  const tasks = useMyProjectTasks();
  const day = today();
  const until = today(new Date(Date.now() + SOON_DAYS * 86_400_000));
  const due = (tasks.data?.items ?? []).filter((task) => task.dueDate !== null && task.dueDate <= until);
  return (
    <OverviewCard
      id="overview-due-tasks"
      title={t("dueSoon")}
      hint={t("dueSoonHint")}
      icon={<CalendarClock />}
    >
      {tasks.isPending ? (
        <LoadingState />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : due.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title={t("nothingDue")}
          description={t("nothingDueHint")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/tasks">{t("openMyTasks")}</Link>
            </Button>
          }
        />
      ) : (
        <ul className="-mx-4 divide-y">
          {due.map((task) => (
            <li key={task.id}>
              <TaskRow task={task} showProject today={day} />
            </li>
          ))}
        </ul>
      )}
    </OverviewCard>
  );
}
