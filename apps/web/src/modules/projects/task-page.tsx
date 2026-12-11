import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Archive, ArchiveRestore, FolderInput, Inbox, Pencil, Send } from "lucide-react";
import { toast } from "sonner";
import {
  COMMENT_MAX,
  formatTaskRef,
  TASK_STATUSES,
  type TaskDetail,
  type TaskStatus,
} from "@hub/shared/api/projects";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/ui/components/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/ui/components/dialog";
import { Label } from "@/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { Textarea } from "@/ui/components/textarea";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useProjectAction, useProjects, useTask } from "./api";
import { messages } from "./messages";
import { ByLine, HistoryList, PriorityBadge, ProjectLink, TaskStatusBadge } from "./parts";
import { TaskDialog } from "./task-dialog";

function StatusSelect({ task }: { task: TaskDetail }) {
  const t = useT(messages);
  const act = useProjectAction();
  const [pending, setPending] = useState(false);
  const change = async (status: TaskStatus) => {
    setPending(true);
    try {
      await act("patch", `/tasks/${formatTaskRef(task.number)}`, { status });
      toast.success(t("statusChanged", { status: t(`task_${status}`) }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <NativeSelect
      aria-label={t("status")}
      value={task.status}
      disabled={pending}
      onChange={(event) => void change(event.target.value as TaskStatus)}
    >
      {TASK_STATUSES.map((value) => (
        <NativeSelectOption key={value} value={value}>
          {t(`task_${value}`)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

function ArchiveButton({ task }: { task: TaskDetail }) {
  const t = useT(messages);
  const act = useProjectAction();
  const [pending, setPending] = useState(false);
  const toggle = async () => {
    setPending(true);
    try {
      await act("post", `/tasks/${formatTaskRef(task.number)}/${task.archived ? "restore" : "archive"}`);
      toast.success(task.archived ? t("taskRestored") : t("taskArchived"));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Button variant="outline" disabled={pending} onClick={() => void toggle()}>
      {pending ? <Spinner /> : task.archived ? <ArchiveRestore /> : <Archive />}
      {task.archived ? t("restore") : t("archive")}
    </Button>
  );
}

/** Moves a task from the inbox into a project that is not done. */
function MoveDialog({ task }: { task: TaskDetail }) {
  const t = useT(messages);
  const tc = useT(common);
  const act = useProjectAction();
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const projects = useProjects({});
  const choices = (projects.data?.items ?? []).filter((project) => project.status !== "done");
  const move = async () => {
    const project = choices.find((choice) => choice.id === projectId);
    if (!project) return;
    setPending(true);
    setProblem(null);
    try {
      await act("post", `/tasks/${formatTaskRef(task.number)}/move`, { projectId });
      toast.success(t("taskMoved", { ref: formatTaskRef(task.number), project: project.name }));
      setOpen(false);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <FolderInput />
          {t("moveToProject")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("moveToProject")}</DialogTitle>
          <DialogDescription>{t("moveToProjectHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void move();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="move-project">{t("project")}</Label>
            <NativeSelect
              id="move-project"
              wrapperClassName="w-full"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <NativeSelectOption value="">{t("choose")}</NativeSelectOption>
              {choices.map((project) => (
                <NativeSelectOption key={project.id} value={project.id}>
                  {project.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          {problem ? (
            <Alert variant="destructive">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending || projectId === ""}>
              {pending ? <Spinner /> : null}
              {t("move")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Comments({ task }: { task: TaskDetail }) {
  const t = useT(messages);
  const format = useFormatter();
  const act = useProjectAction();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    setPending(true);
    setProblem(null);
    try {
      await act("post", `/tasks/${formatTaskRef(task.number)}/comments`, { text });
      setText("");
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Card className="py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">{t("comments")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 px-4">
        {task.commentList.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noComments")}</p>
        ) : (
          <ol className="grid gap-3">
            {task.commentList.map((comment) => (
              <li key={comment.id} className="grid gap-1">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <ByLine name={comment.author.name} app={comment.app} />
                  <time className="text-muted-foreground text-xs" dateTime={comment.createdAt}>
                    {format.dateTime(comment.createdAt)}
                  </time>
                </p>
                <p className="text-sm whitespace-pre-wrap">{comment.text}</p>
              </li>
            ))}
          </ol>
        )}
        {task.archived ? null : (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <Textarea
              aria-label={t("addComment")}
              placeholder={t("addComment")}
              rows={3}
              maxLength={COMMENT_MAX}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {problem ? (
              <Alert variant="destructive">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={pending || text.trim() === ""}>
                {pending ? <Spinner /> : <Send />}
                {t("comment")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** One task: its fields, comments and changes, with Undo. */
export function TaskPage({ taskRef }: { taskRef: string }) {
  const t = useT(messages);
  const format = useFormatter();
  const task = useTask(taskRef);
  if (task.isPending)
    return (
      <Page>
        <LoadingState />
      </Page>
    );
  if (task.isError)
    return (
      <Page>
        <ErrorState error={task.error} onRetry={() => void task.refetch()} />
      </Page>
    );
  const data = task.data;
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground font-mono text-base">{formatTaskRef(data.number)}</span>
            {data.title}
          </span>
        }
        description={
          data.project ? (
            <ProjectLink number={data.project.number} name={data.project.name} />
          ) : (
            <Link
              to="/projects/inbox"
              className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
            >
              <Inbox className="size-4" aria-hidden />
              {t("inbox")}
            </Link>
          )
        }
        actions={
          data.canEdit ? (
            <>
              {data.project || data.archived ? null : <MoveDialog task={data} />}
              {data.archived ? null : (
                <TaskDialog
                  task={data}
                  trigger={
                    <Button variant="outline">
                      <Pencil />
                      {t("edit")}
                    </Button>
                  }
                />
              )}
              <ArchiveButton task={data} />
            </>
          ) : null
        }
      />
      {data.archived ? (
        <Alert>
          <AlertDescription>{t("archivedHint")}</AlertDescription>
        </Alert>
      ) : data.project ? null : (
        <Alert>
          <Inbox />
          <AlertDescription>{t("inboxHint")}</AlertDescription>
        </Alert>
      )}
      <Card className="py-4">
        <CardContent className="grid gap-4 px-4">
          <div className="flex flex-wrap items-center gap-2">
            {data.canEdit && !data.archived ? (
              <StatusSelect task={data} />
            ) : (
              <TaskStatusBadge status={data.status} />
            )}
            <PriorityBadge priority={data.priority} />
          </div>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground text-xs">{t("assignee")}</dt>
              <dd className="text-sm">{data.assignee?.name ?? t("nobody")}</dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground text-xs">{t("dueDate")}</dt>
              <dd className="text-sm">{data.dueDate ? format.date(data.dueDate) : t("none")}</dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground text-xs">{t("createdBy")}</dt>
              <dd className="text-sm">
                {data.createdBy.name}, {format.date(data.createdAt)}
              </dd>
            </div>
          </dl>
          {data.description ? (
            <p className="text-sm whitespace-pre-wrap">{data.description}</p>
          ) : (
            <p className="text-muted-foreground text-sm">{t("noDescription")}</p>
          )}
        </CardContent>
      </Card>
      <Comments task={data} />
      <Card className="py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-base">{t("history")}</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <HistoryList events={data.history} />
        </CardContent>
      </Card>
    </Page>
  );
}
