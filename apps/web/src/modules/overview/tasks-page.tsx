import { ListChecks } from "lucide-react";
import { EmptyState } from "@meldgrove/ui/states";
import { useModules } from "@/app/modules";
import { useCalmDay } from "@/app/calm-mode";
import { useT } from "@/i18n";
import { messages } from "./messages";
import { CalmPage, useDayClock } from "./calm-page";

/** My tasks: the sections of the active modules (`tasks` of a `WebModule`). */
export function MyTasksPage() {
  const t = useT(messages);
  const now = useDayClock();
  return (
    <CalmPage page="tasks" now={now} title={t("tasksTitle")} description={t("tasksDescription")}>
      <TaskSections />
    </CalmPage>
  );
}

function TaskSections() {
  const t = useT(messages);
  const calmDay = useCalmDay();
  const parts = useModules().flatMap((module) => module.tasks ?? []);
  if (!calmDay && !parts.length) {
    return <EmptyState icon={<ListChecks />} title={t("tasksEmpty")} description={t("tasksEmptyText")} />;
  }
  return parts.map(({ id, Component }) => <Component key={id} />);
}
