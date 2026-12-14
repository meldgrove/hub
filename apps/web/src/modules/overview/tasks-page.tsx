import { ListChecks } from "lucide-react";
import { EmptyState } from "@meldgrove/ui/states";
import { useModules } from "@/app/modules";
import { useQuietDay } from "@/app/quiet-mode";
import { useT } from "@/i18n";
import { messages } from "./messages";
import { QuietPage } from "./quiet-page";

/** My tasks: the sections of the active modules (`tasks` of a `WebModule`). */
export function MyTasksPage() {
  const t = useT(messages);
  return (
    <QuietPage page="tasks" title={t("tasksTitle")} description={t("tasksDescription")}>
      <TaskSections />
    </QuietPage>
  );
}

function TaskSections() {
  const t = useT(messages);
  const quietDay = useQuietDay();
  const parts = useModules().flatMap((module) => module.tasks ?? []);
  if (!quietDay && !parts.length) {
    return <EmptyState icon={<ListChecks />} title={t("tasksEmpty")} description={t("tasksEmptyText")} />;
  }
  return parts.map(({ id, Component }) => <Component key={id} />);
}
