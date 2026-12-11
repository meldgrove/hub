import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, Check, ChevronDown, Plus, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  DECISION_MAX,
  NOTES_MAX,
  TASK_TITLE_MAX,
  TITLE_MAX,
  TRANSCRIPT_MAX,
  type LogEvent,
  type MeetingLog,
  type MeetingTask,
  type Suggestions,
} from "@hub/shared/api/meetings";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/components/collapsible";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { Input } from "@/ui/components/input";
import { Label } from "@/ui/components/label";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/ui/components/native-select";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { Textarea } from "@/ui/components/textarea";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useLog, useMeetingAction, usePeople } from "./api";
import { messages } from "./messages";
import { useWhen } from "./parts";

type Act = ReturnType<typeof useMeetingAction>;

/** Runs a change; a failure becomes a message. True when it worked. */
async function attempt(run: () => Promise<unknown>, done?: string) {
  try {
    await run();
    if (done) toast.success(done);
    return true;
  } catch (error) {
    toast.error(errorMessage(error));
    return false;
  }
}

function Section(props: { title: string; hint?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1.5">
          <CardTitle>
            <h2>{props.title}</h2>
          </CardTitle>
          {props.hint ? <CardDescription>{props.hint}</CardDescription> : null}
        </div>
        {props.actions}
      </CardHeader>
      <CardContent>{props.children}</CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

function NotesEditor({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const [title, setTitle] = useState(log.title);
  const [notes, setNotes] = useState(log.notes);
  const [base, setBase] = useState(log.updatedAt);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  // A change from elsewhere (a draft added, another person) shows while nothing is typed.
  if (!dirty && base !== log.updatedAt) {
    setTitle(log.title);
    setNotes(log.notes);
    setBase(log.updatedAt);
  }
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    await attempt(async () => {
      const { changed } = await act<{ changed: boolean }>("put", `/logs/${log.id}`, {
        title,
        notes,
        updatedAt: base,
      });
      setDirty(false);
      toast.success(changed ? t("notesSaved") : t("noChanges"));
    });
    setPending(false);
  };
  return (
    <form className="grid gap-4" onSubmit={(event) => void save(event)}>
      <div className="grid gap-2">
        <Label htmlFor="meeting-title">{t("logTitle")}</Label>
        <Input
          id="meeting-title"
          value={title}
          readOnly={pending}
          required
          maxLength={TITLE_MAX}
          onChange={(event) => {
            setTitle(event.target.value);
            setDirty(true);
          }}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="meeting-notes">{t("notes")}</Label>
        <Textarea
          id="meeting-notes"
          value={notes}
          readOnly={pending}
          rows={12}
          maxLength={NOTES_MAX}
          placeholder={t("notesPlaceholder")}
          onChange={(event) => {
            setNotes(event.target.value);
            setDirty(true);
          }}
        />
      </div>
      <div>
        <Button type="submit" disabled={pending || !dirty}>
          {pending ? <Spinner /> : null}
          {t("saveNotes")}
        </Button>
      </div>
    </form>
  );
}

function TranscriptEditor({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const [text, setText] = useState(log.transcript);
  const [base, setBase] = useState(log.transcriptUpdatedAt);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  // A transcript someone else saved shows while nothing is pasted here.
  if (!dirty && base !== log.transcriptUpdatedAt) {
    setText(log.transcript);
    setBase(log.transcriptUpdatedAt);
  }
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    await attempt(async () => {
      const { changed } = await act<{ changed: boolean }>("put", `/logs/${log.id}/transcript`, {
        transcript: text,
        updatedAt: base,
      });
      setDirty(false);
      toast.success(changed ? t("transcriptSaved") : t("noChanges"));
    });
    setPending(false);
  };
  return (
    <form className="grid gap-4" onSubmit={(event) => void save(event)}>
      <Textarea
        aria-label={t("transcript")}
        value={text}
        // What is typed while saving would be replaced by the saved text.
        readOnly={pending}
        rows={8}
        maxLength={TRANSCRIPT_MAX}
        placeholder={t("transcriptPlaceholder")}
        className="max-h-[32rem]"
        onChange={(event) => {
          setText(event.target.value);
          setDirty(true);
        }}
      />
      <div>
        <Button type="submit" variant="outline" disabled={pending || !dirty}>
          {pending ? <Spinner /> : null}
          {t("saveTranscript")}
        </Button>
      </div>
    </form>
  );
}

/** The transcript: pasted by the meeting's people, collapsed for everyone else. */
function Transcript({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  if (log.canEdit)
    return (
      <Section title={t("transcript")} hint={t("transcriptHint")}>
        <TranscriptEditor log={log} act={act} />
      </Section>
    );
  if (!log.transcript) return null;
  return (
    <Section title={t("transcript")}>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="group -ml-3">
            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
            {t("showTranscript")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className="mt-3 max-h-[32rem] overflow-y-auto text-sm break-words whitespace-pre-wrap">
            {log.transcript}
          </p>
        </CollapsibleContent>
      </Collapsible>
    </Section>
  );
}

function Notes({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  return (
    <Section title={t("notes")} hint={log.canEdit ? t("notesHint") : undefined}>
      {log.canEdit ? (
        <NotesEditor log={log} act={act} />
      ) : log.notes ? (
        <p className="text-sm break-words whitespace-pre-wrap">{log.notes}</p>
      ) : (
        <p className="text-muted-foreground text-sm">{t("noNotes")}</p>
      )}
    </Section>
  );
}

function Drafts({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  if (log.drafts.length === 0) return null;
  return (
    <Section title={t("drafts")}>
      <ul className="grid gap-4">
        {log.drafts.map((draft) => (
          <li key={draft.id} className="grid gap-2 rounded-md border p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <Sparkles className="size-3.5" aria-hidden />
              {t("draftBy", { app: draft.app, name: draft.author?.name ?? "?" })}
            </p>
            <p className="text-sm break-words whitespace-pre-wrap">{draft.text}</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() =>
                  void attempt(() => act("post", `/logs/${log.id}/drafts/${draft.id}/use`), t("draftUsed"))
                }
              >
                {t("useDraft")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void attempt(() => act("delete", `/logs/${log.id}/drafts/${draft.id}`))}
              >
                {t("dismissDraft")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Decisions and tasks
// ---------------------------------------------------------------------------

/** The Logbook's form for a decision, filled in from the meeting. */
function LogbookLink({ log, text }: { log: MeetingLog; text: string }) {
  const t = useT(messages);
  return (
    <Button asChild variant="ghost" size="sm">
      <Link
        to="/logbook/new"
        search={{
          type: "decision",
          title: text.slice(0, 120),
          decision: text,
          link: `${window.location.origin}/meetings/${log.id}`,
        }}
      >
        <BookOpen />
        {t("toLogbook")}
      </Link>
    </Button>
  );
}

function AddLine(props: {
  label: string;
  max: number;
  button: string;
  onAdd: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setPending(true);
    if (await props.onAdd(text.trim())) setText("");
    setPending(false);
  };
  return (
    <form className="flex gap-2" onSubmit={(event) => void submit(event)}>
      <Input
        aria-label={props.label}
        value={text}
        maxLength={props.max}
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit" variant="outline" disabled={pending || !text.trim()}>
        {pending ? <Spinner /> : <Plus />}
        {props.button}
      </Button>
    </form>
  );
}

function Decisions({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const logbook = useMe().modules.includes("logbook");
  return (
    <Section title={t("decisions")} hint={t("decisionsHint")}>
      <div className="grid gap-4">
        {log.decisions.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noDecisions")}</p>
        ) : (
          <ul className="divide-y" aria-label={t("decisions")}>
            {log.decisions.map((decision) => (
              <li key={decision.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
                <p className="min-w-0 flex-1 text-sm break-words">{decision.text}</p>
                {logbook ? <LogbookLink log={log} text={decision.text} /> : null}
                {log.canEdit ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("remove")}
                    onClick={() =>
                      void attempt(() => act("delete", `/logs/${log.id}/decisions/${decision.id}`))
                    }
                  >
                    <X />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {log.canEdit ? (
          <AddLine
            label={t("decision")}
            max={DECISION_MAX}
            button={t("addDecision")}
            onAdd={(text) => attempt(() => act("post", `/logs/${log.id}/decisions`, { text }))}
          />
        ) : null}
      </div>
    </Section>
  );
}

function TaskLine({ task, onRemove }: { task: MeetingTask; onRemove?: () => void }) {
  const t = useT(messages);
  const format = useFormatter();
  const details = [
    task.assignee?.name ?? t("nobody"),
    task.dueDate ? t("dueOn", { date: format.date(task.dueDate) }) : null,
  ];
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm break-words">
          {task.taskNumber ? (
            <Link
              to="/projects/tasks/$ref"
              params={{ ref: `T-${task.taskNumber}` }}
              className="font-medium hover:underline"
            >
              {task.title}
            </Link>
          ) : (
            <span className="font-medium">{task.title}</span>
          )}
        </p>
        <p className="text-muted-foreground text-sm">{details.filter(Boolean).join(" · ")}</p>
      </div>
      {task.done === null ? null : (
        <Badge variant={task.done ? "secondary" : "outline"}>
          {task.done ? <Check aria-hidden /> : null}
          {task.done ? t("done") : t("open")}
        </Badge>
      )}
      {onRemove ? (
        <Button variant="ghost" size="icon" aria-label={t("remove")} onClick={onRemove}>
          <X />
        </Button>
      ) : null}
    </li>
  );
}

/** People to choose as a task's owner: the meeting's people first. */
function OwnerSelect(props: {
  log: MeetingLog;
  value: string;
  onChange: (value: string) => void;
  id?: string;
}) {
  const t = useT(messages);
  const people = usePeople().data?.items ?? [];
  const inMeeting = new Set(
    props.log.attendees.flatMap((attendee) => (attendee.personId ? [attendee.personId] : [])),
  );
  return (
    <NativeSelect
      id={props.id}
      aria-label={t("owner")}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    >
      <NativeSelectOption value="">{t("nobody")}</NativeSelectOption>
      <NativeSelectOptGroup label={props.log.title}>
        {props.log.attendees.flatMap((attendee) =>
          attendee.personId
            ? [
                <NativeSelectOption key={attendee.personId} value={attendee.personId}>
                  {attendee.name}
                </NativeSelectOption>,
              ]
            : [],
        )}
      </NativeSelectOptGroup>
      <NativeSelectOptGroup label="—">
        {people
          .filter((person) => !inMeeting.has(person.id))
          .map((person) => (
            <NativeSelectOption key={person.id} value={person.id}>
              {person.name}
            </NativeSelectOption>
          ))}
      </NativeSelectOptGroup>
    </NativeSelect>
  );
}

function AddTask({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const [title, setTitle] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    const added = await attempt(() => act("post", `/logs/${log.id}/tasks`, { title, assigneeId, dueDate }));
    if (added) {
      setTitle("");
      setAssigneeId("");
      setDueDate("");
    }
    setPending(false);
  };
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_12rem_10rem_auto] sm:items-end"
      onSubmit={(event) => void submit(event)}
    >
      <div className="grid gap-2">
        <Label htmlFor="meeting-task-title">{t("taskTitle")}</Label>
        <Input
          id="meeting-task-title"
          value={title}
          required
          maxLength={TASK_TITLE_MAX}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="meeting-task-owner">{t("owner")}</Label>
        <OwnerSelect id="meeting-task-owner" log={log} value={assigneeId} onChange={setAssigneeId} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="meeting-task-due">{t("due")}</Label>
        <Input
          id="meeting-task-due"
          type="date"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
        />
      </div>
      <Button type="submit" variant="outline" disabled={pending || !title.trim()}>
        {pending ? <Spinner /> : <Plus />}
        {t("addTask")}
      </Button>
    </form>
  );
}

function Tasks({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const projects = useMe().modules.includes("projects");
  return (
    <Section title={t("tasks")} hint={projects ? t("tasksHint") : t("tasksHintOff")}>
      <div className="grid gap-4">
        {log.tasks.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noTasks")}</p>
        ) : (
          <ul className="divide-y" aria-label={t("tasks")}>
            {log.tasks.map((task) => (
              <TaskLine
                key={task.id}
                task={task}
                onRemove={
                  log.canEdit
                    ? () => void attempt(() => act("delete", `/logs/${log.id}/tasks/${task.id}`))
                    : undefined
                }
              />
            ))}
          </ul>
        )}
        {log.canEdit ? <AddTask log={log} act={act} /> : null}
      </div>
    </Section>
  );
}

/** The AI model's suggestions: each one is added only when the person confirms it. */
function Suggest({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const people = new Map(
    log.attendees.flatMap((attendee) => (attendee.personId ? [[attendee.personId, attendee.name]] : [])),
  );
  const [pending, setPending] = useState(false);
  const [found, setFound] = useState<Suggestions | null>(null);
  const run = async () => {
    setPending(true);
    await attempt(async () => setFound(await act<Suggestions>("post", `/logs/${log.id}/suggestions`)));
    setPending(false);
  };
  const drop = (kind: "decisions" | "tasks", index: number) =>
    setFound((current) =>
      current ? { ...current, [kind]: current[kind].filter((_, i) => i !== index) } : current,
    );
  const empty = found !== null && found.decisions.length === 0 && found.tasks.length === 0;
  return (
    <Section
      title={t("suggestions")}
      hint={found ? t("suggestionsHint") : t("suggestHint")}
      actions={
        <Button variant="outline" disabled={pending} onClick={() => void run()}>
          {pending ? <Spinner /> : <Sparkles />}
          {t("suggest")}
        </Button>
      }
    >
      {empty ? <p className="text-muted-foreground text-sm">{t("noSuggestions")}</p> : null}
      {found && !empty ? (
        <ul className="divide-y">
          {found.decisions.map((text, index) => (
            <li key={`d${index}`} className="flex flex-wrap items-center gap-2 py-2">
              <Badge variant="outline">{t("decision")}</Badge>
              <p className="min-w-0 flex-1 text-sm">{text}</p>
              <Button
                size="sm"
                onClick={() =>
                  void attempt(() => act("post", `/logs/${log.id}/decisions`, { text }), t("added")).then(
                    (added) => added && drop("decisions", index),
                  )
                }
              >
                {t("add")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => drop("decisions", index)}>
                {t("skip")}
              </Button>
            </li>
          ))}
          {found.tasks.map((task, index) => (
            <li key={`t${index}`} className="flex flex-wrap items-center gap-2 py-2">
              <Badge variant="outline">{t("taskTitle")}</Badge>
              <p className="min-w-0 flex-1 text-sm">
                {task.title}
                <span className="text-muted-foreground">
                  {" · "}
                  {(task.assigneeId && people.get(task.assigneeId)) || t("nobody")}
                  {task.dueDate ? ` · ${task.dueDate}` : ""}
                </span>
              </p>
              <Button
                size="sm"
                onClick={() =>
                  void attempt(() => act("post", `/logs/${log.id}/tasks`, task), t("added")).then(
                    (added) => added && drop("tasks", index),
                  )
                }
              >
                {t("add")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => drop("tasks", index)}>
                {t("skip")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

function Previous({ log }: { log: MeetingLog }) {
  const t = useT(messages);
  const format = useFormatter();
  if (!log.previous) return null;
  const { previous } = log;
  return (
    <Alert>
      <AlertDescription className="grid gap-2">
        <Link to="/meetings/$id" params={{ id: previous.id }} className="font-medium hover:underline">
          {t("previous", { title: previous.title, date: format.day(previous.startsAt) })}
        </Link>
        {previous.tasks.length === 0 ? (
          <p>{t("previousNone")}</p>
        ) : (
          <ul className="divide-y" aria-label={t("previousOpen")}>
            {previous.tasks.map((task) => (
              <TaskLine key={task.id} task={task} />
            ))}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  );
}

function HistoryItem({ event }: { event: LogEvent }) {
  const t = useT(messages);
  const format = useFormatter();
  const action = event.action.replace(".", "_") as "log_created";
  // Long texts (the notes, the transcript) show their earlier version folded away; short ones inline.
  const long =
    event.action === "log.changed" || event.action === "draft.used" || event.action === "transcript.changed";
  return (
    <li className="grid gap-1 border-b pb-3 last:border-0">
      <p className="text-sm">
        <span className="font-medium">{event.actor?.name ?? "?"}</span> {t(`action_${action}`)}
        {event.app ? <span className="text-muted-foreground"> ({t("via", { app: event.app })})</span> : null}
        {!long && (event.after ?? event.before) ? (
          <span className="text-muted-foreground">: {event.after ?? event.before}</span>
        ) : null}
      </p>
      {event.before && long ? (
        <details className="text-sm">
          <summary className="text-muted-foreground cursor-pointer">{t("before")}</summary>
          <p className="mt-1 break-words whitespace-pre-wrap">{event.before}</p>
        </details>
      ) : null}
      <time className="text-muted-foreground text-xs" dateTime={event.at} title={format.dateTime(event.at)}>
        {format.relative(event.at)}
      </time>
    </li>
  );
}

function History({ log }: { log: MeetingLog }) {
  const t = useT(messages);
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="group">
          <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
          {t("history")}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="mt-3 grid gap-3" aria-label={t("history")}>
          {log.history.map((event, index) => (
            <HistoryItem key={index} event={event} />
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

function DeleteButton({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Trash2 />
        {t("deleteLog")}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        destructive
        title={t("deleteLog")}
        description={t("deleteLogText")}
        confirmLabel={t("deleteLog")}
        onConfirm={async () => {
          try {
            await act("delete", `/logs/${log.id}`);
          } catch (error) {
            toast.error(errorMessage(error));
            throw error;
          }
          toast.success(t("deleted"));
          await navigate({ to: "/meetings" });
        }}
      />
    </>
  );
}

/** One meeting log. */
export function LogPage({ id }: { id: string }) {
  const t = useT(messages);
  const when = useWhen();
  const query = useLog(id);
  const act = useMeetingAction();
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const log = query.data;
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={log.title}
        description={
          <>
            {when(log.startsAt, log.endsAt)}
            {log.writtenBy ? ` · ${t("writtenBy", { name: log.writtenBy.name })}` : null}
          </>
        }
        actions={log.canDelete ? <DeleteButton log={log} act={act} /> : null}
      />
      <ul className="flex flex-wrap gap-2" aria-label={t("attendees")}>
        {log.attendees.map((attendee) => (
          <li key={attendee.email}>
            <Badge variant={attendee.internal ? "secondary" : "outline"} title={attendee.email}>
              {attendee.name}
              {attendee.internal ? null : <span className="text-muted-foreground">· {t("external")}</span>}
            </Badge>
          </li>
        ))}
      </ul>
      <Previous log={log} />
      {log.canEdit ? null : (
        <Alert>
          <AlertDescription>{t("readOnly")}</AlertDescription>
        </Alert>
      )}
      <Drafts log={log} act={act} />
      <Notes log={log} act={act} />
      {log.canSuggest ? <Suggest log={log} act={act} /> : null}
      <Decisions log={log} act={act} />
      <Tasks log={log} act={act} />
      <Transcript log={log} act={act} />
      <History log={log} />
    </Page>
  );
}
