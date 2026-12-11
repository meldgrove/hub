import { ListChecks } from "lucide-react";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState } from "@/ui/components/states";
import { useModules } from "@/app/modules";
import { useT } from "@/i18n";
import { messages } from "./messages";

/** My tasks: the sections of the active modules (`tasks` of a `WebModule`). */
export function MyTasksPage() {
  const t = useT(messages);
  const parts = useModules().flatMap((module) => module.tasks ?? []);
  return (
    <Page className="max-w-4xl">
      <PageHeader title={t("tasksTitle")} description={t("tasksDescription")} />
      {parts.map(({ id, Component }) => (
        <Component key={id} />
      ))}
      {parts.length === 0 ? (
        <EmptyState icon={<ListChecks />} title={t("tasksEmpty")} description={t("tasksEmptyText")} />
      ) : null}
    </Page>
  );
}
