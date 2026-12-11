import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { FolderKanban, Inbox, Plus, Search } from "lucide-react";
import { PROJECT_STATUSES, type ProjectStatus } from "@hub/shared/api/projects";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Input } from "@/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { useDebounced } from "@/hooks/use-debounced";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useProjects } from "./api";
import { messages } from "./messages";
import { ProjectLink, ProjectStatusBadge } from "./parts";

/** Every project, active ones first. */
export function ProjectsPage() {
  const t = useT(messages);
  const format = useFormatter();
  const [text, setText] = useState("");
  const [status, setStatus] = useState<ProjectStatus | "">("");
  const q = useDebounced(text.trim(), 300);
  const projects = useProjects({ q: q || undefined, status: status || undefined });
  const filtered = Boolean(q || status);
  return (
    <Page className="max-w-5xl">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/projects/inbox">
                <Inbox />
                {t("inbox")}
              </Link>
            </Button>
            <Button asChild>
              <Link to="/projects/new">
                <Plus />
                {t("newProject")}
              </Link>
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            className="pl-8"
            aria-label={t("searchProjects")}
            placeholder={t("searchProjects")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <NativeSelect
          aria-label={t("status")}
          value={status}
          onChange={(event) => setStatus(event.target.value as ProjectStatus | "")}
        >
          <NativeSelectOption value="">{t("anyStatus")}</NativeSelectOption>
          {PROJECT_STATUSES.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {t(`project_${value}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {projects.isPending ? (
        <LoadingState />
      ) : projects.isError ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : projects.data.items.length === 0 ? (
        <EmptyState
          icon={<FolderKanban />}
          title={filtered ? t("noProjectsFound") : t("noProjects")}
          description={filtered ? t("noProjectsFoundHint") : t("noProjectsHint")}
        />
      ) : (
        <ul className="grid gap-3" aria-label={t("title")}>
          {projects.data.items.map((project) => (
            <li key={project.id}>
              <Card className="py-4">
                <CardContent className="grid gap-2 px-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ProjectLink number={project.number} name={project.name} />
                    <ProjectStatusBadge status={project.status} />
                  </div>
                  {project.goal ? (
                    <p className="text-muted-foreground line-clamp-2 text-sm">{project.goal}</p>
                  ) : null}
                  <p className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
                    <span>{project.owner.name}</span>
                    {project.team ? <span>{project.team.name}</span> : null}
                    {project.deadline ? (
                      <span>{t("deadlineOn", { date: format.date(project.deadline) })}</span>
                    ) : null}
                    <span>{t("taskCounts", { open: project.openTasks, done: project.doneTasks })}</span>
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
