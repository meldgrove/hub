import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { AlertCircle } from "lucide-react";
import { toast } from "sonner";
import {
  formatTaskRef,
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskInputSchema,
  type TaskDetail,
  type TaskInput,
  type TaskRef,
} from "@hub/shared/api/projects";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/ui/components/dialog";
import { Spinner } from "@/ui/components/spinner";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useSchemaResolver } from "@/lib/validation";
import { useProjectAction, useProjectOptions } from "./api";
import { PickerField, problemOf, SelectField, TextAreaField, TextField } from "./fields";
import { messages } from "./messages";

type Values = {
  title: string;
  description: string;
  status: string;
  priority: string;
  assigneeId: string;
  dueDate: string;
};

/** A new task: assigned to the person who adds it, until they choose someone else or nobody. */
const newTask = (assigneeId: string): Values => ({
  title: "",
  description: "",
  status: "todo",
  priority: "normal",
  assigneeId,
  dueDate: "",
});

function TaskForm(props: {
  initial: Values;
  /** Creates a task in this project (P-3), in the inbox without one, or changes `task`. */
  projectRef?: string;
  task?: TaskDetail;
  onDone: () => void;
}) {
  const t = useT(messages);
  const tc = useT(common);
  const act = useProjectAction();
  const people = (useProjectOptions().data?.people ?? []).map((person) => ({
    value: person.id,
    label: person.name,
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const resolver = useSchemaResolver<Values, TaskInput>(taskInputSchema);
  const form = useForm<Values, unknown, TaskInput>({ resolver, defaultValues: props.initial });

  const submit = form.handleSubmit(async (input) => {
    setProblem(null);
    try {
      if (props.task) {
        const result = await act<{ changed: boolean }>(
          "patch",
          `/tasks/${formatTaskRef(props.task.number)}`,
          input,
        );
        toast.success(result.changed ? t("taskSaved") : t("noChanges"));
      } else {
        const to = props.projectRef ? `/${props.projectRef}/tasks` : "/inbox";
        const created = await act<TaskRef>("post", to, input);
        toast.success(t("taskCreated", { ref: formatTaskRef(created.number) }));
      }
      props.onDone();
    } catch (error) {
      setProblem(problemOf(form, error));
    }
  });

  return (
    <form className="grid gap-4" onSubmit={(event) => void submit(event)} noValidate>
      <TextField form={form} name="title" label={t("taskTitle")} required />
      <TextAreaField form={form} name="description" label={t("taskDescription")} rows={5} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          form={form}
          name="status"
          label={t("status")}
          options={TASK_STATUSES.map((value) => ({ value, label: t(`task_${value}`) }))}
        />
        <SelectField
          form={form}
          name="priority"
          label={t("priority")}
          options={TASK_PRIORITIES.map((value) => ({ value, label: t(`priority_${value}`) }))}
        />
        <PickerField form={form} name="assigneeId" label={t("assignee")} options={people} clearable />
        <TextField form={form} name="dueDate" type="date" label={t("dueDate")} />
      </div>
      {problem ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={props.onDone} disabled={form.formState.isSubmitting}>
          {tc("cancel")}
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Spinner /> : null}
          {props.task ? tc("save") : t("addTask")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "New task" in a project or the inbox, or "Edit" on a task: a dialog with the task's fields. */
export function TaskDialog(props: { trigger: ReactNode; projectRef?: string; task?: TaskDetail }) {
  const t = useT(messages);
  const me = useMe();
  const [open, setOpen] = useState(false);
  const task = props.task;
  const initial: Values = task
    ? {
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        assigneeId: task.assignee?.id ?? "",
        dueDate: task.dueDate ?? "",
      }
    : newTask(me.id);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{props.trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{task ? t("editTask") : t("newTask")}</DialogTitle>
          <DialogDescription>
            {task ? formatTaskRef(task.number) : props.projectRef ? t("newTaskHint") : t("newInboxTaskHint")}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <TaskForm
            initial={initial}
            projectRef={props.projectRef}
            task={task}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
