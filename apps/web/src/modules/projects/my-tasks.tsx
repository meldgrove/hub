import { Link } from "@tanstack/react-router";
import { ListTodo } from "lucide-react";
import { Button } from "@/ui/components/button";
import { Card } from "@/ui/components/card";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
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
