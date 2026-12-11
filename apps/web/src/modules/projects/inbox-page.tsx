import { useState } from "react";
import { Inbox, Plus } from "lucide-react";
import { TASK_FILTERS, type TaskFilter, type TaskListQuery } from "@hub/shared/api/projects";
import { Button } from "@/ui/components/button";
import { Card } from "@/ui/components/card";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { useInboxTasks } from "./api";
import { messages } from "./messages";
import { TaskRow, today } from "./parts";
import { TaskDialog } from "./task-dialog";

/** The inbox: the person's tasks without a project, which only they and the task's other person see. */
export function InboxPage() {
  const t = useT(messages);
  const [query, setQuery] = useState<TaskListQuery>({ status: "open" });
  const tasks = useInboxTasks(query);
  const day = today();
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={t("inbox")}
        description={t("inboxDescription")}
        actions={
          <TaskDialog
            trigger={
              <Button>
                <Plus />
                {t("newTask")}
              </Button>
            }
          />
        }
      />
      <div>
        <NativeSelect
          aria-label={t("status")}
          value={query.status ?? ""}
          onChange={(event) =>
            setQuery({ ...query, status: (event.target.value || undefined) as TaskFilter | undefined })
          }
        >
          <NativeSelectOption value="">{t("filter_all")}</NativeSelectOption>
          {TASK_FILTERS.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {t(`filter_${value}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {tasks.isPending ? (
        <LoadingState />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : tasks.data.items.length === 0 ? (
        <EmptyState icon={<Inbox />} title={t("noInboxTasks")} description={t("noInboxTasksHint")} />
      ) : (
        <Card className="py-0">
          <ul className="divide-y" aria-label={t("inbox")}>
            {tasks.data.items.map((task) => (
              <li key={task.id}>
                <TaskRow task={task} today={day} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
