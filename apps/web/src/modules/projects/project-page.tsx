import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bot, Kanban, List, ListTodo, Pencil, Plus } from "lucide-react";
import {
  formatProjectRef,
  TASK_FILTERS,
  type ProjectDetail,
  type TaskFilter,
  type TaskListQuery,
} from "@hub/shared/api/projects";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/components/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { useProject, useProjectHistory, useProjectOptions, useProjectTasks } from "./api";
import { TaskBoard } from "./board";
import { messages } from "./messages";
import { HistoryList, ProjectStatusBadge, TaskRow, today } from "./parts";
import { TaskDialog } from "./task-dialog";

function Fact(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground text-xs">{props.label}</dt>
      <dd className="text-sm">{props.children}</dd>
    </div>
  );
}

function Details({ project }: { project: ProjectDetail }) {
  const t = useT(messages);
  const format = useFormatter();
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label={t("owner")}>{project.owner.name}</Fact>
          <Fact label={t("members")}>
            {project.members.length > 0 ? project.members.map((member) => member.name).join(", ") : t("none")}
          </Fact>
          <Fact label={t("team")}>{project.team?.name ?? t("none")}</Fact>
          <Fact label={t("startDate")}>{project.startDate ? format.date(project.startDate) : t("none")}</Fact>
          <Fact label={t("deadline")}>{project.deadline ? format.date(project.deadline) : t("none")}</Fact>
          <Fact label={t("tasks")}>
            {t("taskCounts", { open: project.openTasks, done: project.doneTasks })}
          </Fact>
        </dl>
        {project.links.length > 0 ? (
          <ul className="mt-3 grid gap-1 text-sm">
            {project.links.map((link) => (
              <li key={link} className="truncate">
                <a
                  href={link}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {link}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Instructions({ project }: { project: ProjectDetail }) {
  const t = useT(messages);
  return (
    <Card className="py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bot className="text-muted-foreground size-4" aria-hidden />
          {t("instructions")}
        </CardTitle>
        <CardDescription>{t("instructionsHint")}</CardDescription>
      </CardHeader>
      <CardContent className="px-4">
        {project.instructions ? (
          <p className="text-sm whitespace-pre-wrap">{project.instructions}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{t("noInstructions")}</p>
        )}
      </CardContent>
    </Card>
  );
}

/** How the project page shows its tasks: a list with filters, or a board with a column per status. */
export type TaskView = "list" | "board";

function Tasks(props: { project: ProjectDetail; view: TaskView; onView: (view: TaskView) => void }) {
  const { project, view } = props;
  const t = useT(messages);
  const ref = formatProjectRef(project.number);
  const [query, setQuery] = useState<TaskListQuery>({ status: "open" });
  const tasks = useProjectTasks(ref, query, view === "list");
  const people = useProjectOptions().data?.people ?? [];
  const day = today();
  return (
    <div className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label={t("view")}
            value={view}
            onValueChange={(value) => {
              if (value === "list" || value === "board") props.onView(value);
            }}
          >
            <ToggleGroupItem value="list" className="px-3">
              <List />
              {t("viewList")}
            </ToggleGroupItem>
            <ToggleGroupItem value="board" className="px-3">
              <Kanban />
              {t("viewBoard")}
            </ToggleGroupItem>
          </ToggleGroup>
          {view === "list" ? (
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
          ) : null}
          <NativeSelect
            aria-label={t("assignee")}
            value={query.assignee ?? ""}
            onChange={(event) => setQuery({ ...query, assignee: event.target.value || undefined })}
          >
            <NativeSelectOption value="">{t("anyone")}</NativeSelectOption>
            <NativeSelectOption value="none">{t("nobody")}</NativeSelectOption>
            {people.map((person) => (
              <NativeSelectOption key={person.id} value={person.id}>
                {person.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {project.canEdit ? (
          <TaskDialog
            projectRef={ref}
            trigger={
              <Button>
                <Plus />
                {t("newTask")}
              </Button>
            }
          />
        ) : null}
      </div>
      {view === "board" ? (
        <TaskBoard project={project} assignee={query.assignee} />
      ) : tasks.isPending ? (
        <LoadingState />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : tasks.data.items.length === 0 ? (
        <EmptyState
          icon={<ListTodo />}
          title={t("noTasks")}
          description={project.canEdit ? t("noTasksHint") : t("noTasksReadOnly")}
        />
      ) : (
        <Card className="py-0">
          <ul className="divide-y" aria-label={t("tasks")}>
            {tasks.data.items.map((task) => (
              <li key={task.id}>
                <TaskRow task={task} today={day} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function ProjectHistory({ project, open }: { project: ProjectDetail; open: boolean }) {
  const history = useProjectHistory(formatProjectRef(project.number), open);
  if (history.isPending) return <LoadingState />;
  if (history.isError) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <HistoryList events={history.data.items} showTask />
      </CardContent>
    </Card>
  );
}

/** One project: goal, details, instructions for AI, tasks (list or board) and the history of changes. */
export function ProjectPage(props: {
  projectRef: string;
  view?: TaskView;
  onView?: (view: TaskView) => void;
}) {
  const { projectRef } = props;
  const t = useT(messages);
  const project = useProject(projectRef);
  const [tab, setTab] = useState("tasks");
  if (project.isPending)
    return (
      <Page>
        <LoadingState />
      </Page>
    );
  if (project.isError)
    return (
      <Page>
        <ErrorState error={project.error} onRetry={() => void project.refetch()} />
      </Page>
    );
  const data = project.data;
  const ref = formatProjectRef(data.number);
  return (
    <Page className="max-w-5xl">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground font-mono text-base">{ref}</span>
            {data.name}
          </span>
        }
        description={data.goal || undefined}
        actions={
          <>
            <ProjectStatusBadge status={data.status} />
            {data.canEdit ? (
              <Button asChild variant="outline">
                <Link to="/projects/$ref/edit" params={{ ref }}>
                  <Pencil />
                  {t("edit")}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <Details project={data} />
      <Instructions project={data} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="tasks">{t("tasks")}</TabsTrigger>
          <TabsTrigger value="history">{t("history")}</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks" className="pt-3">
          <Tasks project={data} view={props.view ?? "list"} onView={props.onView ?? (() => undefined)} />
        </TabsContent>
        <TabsContent value="history" className="pt-3">
          <ProjectHistory project={data} open={tab === "history"} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
