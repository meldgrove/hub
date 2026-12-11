import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import {
  formatProjectRef,
  PROJECT_STATUSES,
  projectInputSchema,
  type ProjectDetail,
  type ProjectInput,
  type ProjectRef,
} from "@hub/shared/api/projects";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { useSchemaResolver } from "@/lib/validation";
import { useProject, useProjectAction, useProjectOptions } from "./api";
import { PickerField, problemOf, SelectField, TextAreaField, TextField } from "./fields";
import { messages } from "./messages";

type Values = {
  name: string;
  goal: string;
  status: string;
  ownerId: string;
  teamId: string;
  memberIds: string[];
  startDate: string;
  deadline: string;
  instructions: string;
  links: string;
};

/** The links textarea: one address per line, sent as a list. */
const withLinkList = (value: unknown): unknown => {
  if (!value || typeof value !== "object") return value;
  const links = (value as { links?: unknown }).links;
  if (typeof links !== "string") return value;
  return {
    ...value,
    links: links
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  };
};
const schema = z.preprocess(withLinkList, projectInputSchema);

/** People and teams as picker options; inactive teams only when chosen already. */
function useChoices(teamId: string | null) {
  const options = useProjectOptions().data;
  return useMemo(
    () => ({
      people: (options?.people ?? []).map((person) => ({ value: person.id, label: person.name })),
      teams: (options?.teams ?? [])
        .filter((team) => team.active || team.id === teamId)
        .map((team) => ({ value: team.id, label: team.name })),
    }),
    [options, teamId],
  );
}

function ProjectForm(props: { initial: Values; editing?: { ref: string } }) {
  const t = useT(messages);
  const tc = useT(common);
  const act = useProjectAction();
  const navigate = useNavigate();
  const choices = useChoices(props.initial.teamId || null);
  const [problem, setProblem] = useState<string | null>(null);
  const resolver = useSchemaResolver<Values, ProjectInput>(schema);
  const form = useForm<Values, unknown, ProjectInput>({ resolver, defaultValues: props.initial });

  const submit = form.handleSubmit(async (input) => {
    setProblem(null);
    try {
      if (props.editing) {
        await act("put", `/${props.editing.ref}`, input);
        toast.success(t("projectSaved"));
        await navigate({ to: "/projects/$ref", params: { ref: props.editing.ref } });
      } else {
        const created = await act<ProjectRef>("post", "", input);
        const ref = formatProjectRef(created.number);
        toast.success(t("projectCreated", { ref }));
        await navigate({ to: "/projects/$ref", params: { ref } });
      }
    } catch (error) {
      setProblem(problemOf(form, error));
    }
  });

  return (
    <form className="grid gap-6" onSubmit={(event) => void submit(event)} noValidate>
      <Card className="py-5">
        <CardContent className="grid gap-5 px-5">
          <TextField form={form} name="name" label={t("name")} required />
          <TextAreaField form={form} name="goal" label={t("goal")} description={t("goalHint")} rows={4} />
          <div className="grid gap-5 md:grid-cols-2">
            <SelectField
              form={form}
              name="status"
              label={t("status")}
              options={PROJECT_STATUSES.map((value) => ({ value, label: t(`project_${value}`) }))}
            />
            <PickerField form={form} name="ownerId" label={t("owner")} options={choices.people} required />
            <PickerField
              form={form}
              name="memberIds"
              label={t("members")}
              description={t("membersHint")}
              options={choices.people}
              multiple
            />
            <PickerField form={form} name="teamId" label={t("team")} options={choices.teams} clearable />
            <TextField form={form} name="startDate" type="date" label={t("startDate")} />
            <TextField form={form} name="deadline" type="date" label={t("deadline")} />
          </div>
        </CardContent>
      </Card>
      <Card className="py-5">
        <CardContent className="grid gap-5 px-5">
          <TextAreaField
            form={form}
            name="instructions"
            label={t("instructions")}
            description={t("instructionsHint")}
            rows={6}
          />
          <TextAreaField form={form} name="links" label={t("links")} description={t("linksHint")} rows={3} />
        </CardContent>
      </Card>
      {problem ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button asChild variant="outline">
          {props.editing ? (
            <Link to="/projects/$ref" params={{ ref: props.editing.ref }}>
              {tc("cancel")}
            </Link>
          ) : (
            <Link to="/projects">{tc("cancel")}</Link>
          )}
        </Button>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Spinner /> : null}
          {props.editing ? tc("save") : t("createProject")}
        </Button>
      </div>
    </form>
  );
}

export function NewProjectPage() {
  const t = useT(messages);
  const me = useMe();
  const initial: Values = {
    name: "",
    goal: "",
    status: "active",
    ownerId: me.id,
    teamId: "",
    memberIds: [],
    startDate: "",
    deadline: "",
    instructions: "",
    links: "",
  };
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("newProject")} description={t("newProjectHint")} />
      <ProjectForm initial={initial} />
    </Page>
  );
}

const valuesOf = (project: ProjectDetail): Values => ({
  name: project.name,
  goal: project.goal,
  status: project.status,
  ownerId: project.owner.id,
  teamId: project.team?.id ?? "",
  memberIds: project.members.map((member) => member.id),
  startDate: project.startDate ?? "",
  deadline: project.deadline ?? "",
  instructions: project.instructions,
  links: project.links.join("\n"),
});

export function EditProjectPage({ projectRef }: { projectRef: string }) {
  const t = useT(messages);
  const project = useProject(projectRef);
  return (
    <Page className="max-w-3xl">
      <PageHeader title={t("editProject")} description={project.data?.name} />
      {project.isPending ? (
        <LoadingState />
      ) : project.isError ? (
        <ErrorState error={project.error} onRetry={() => void project.refetch()} />
      ) : (
        <ProjectForm
          initial={valuesOf(project.data)}
          editing={{ ref: formatProjectRef(project.data.number) }}
        />
      )}
    </Page>
  );
}
