import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, ChevronDown, Plus, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  DECISION_MAX,
  LONG_LOG_ACTIONS,
  NOTES_MAX,
  TITLE_MAX,
  TRANSCRIPT_MAX,
  type LogEvent,
  type MeetingLog,
  type Suggestions,
} from "@hub/shared/api/meetings";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@meldgrove/ui/collapsible";
import { ConfirmDialog } from "@meldgrove/ui/confirm-dialog";
import { Input } from "@meldgrove/ui/input";
import { Label } from "@meldgrove/ui/label";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { Spinner } from "@meldgrove/ui/spinner";
import { ErrorState, LoadingState } from "@meldgrove/ui/states";
import { Textarea } from "@meldgrove/ui/textarea";
import { useMe } from "@/hooks/use-me";
import { useCalmDetails } from "@/components/calm-details";
import { discardUnsavedInput, useUnsavedInput } from "@/app/unsaved-input";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useLog, useLogHistory, useMeetingAction } from "./api";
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

function NotesEditor(props: { log: MeetingLog; act: Act; onDirty: (dirty: boolean) => void }) {
  const { log, act, onDirty } = props;
  const t = useT(messages);
  const [title, setTitle] = useState(log.title);
  const [notes, setNotes] = useState(log.notes);
  const [base, setBase] = useState(log.updatedAt);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useUnsavedInput(dirty);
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
  useUnsavedInput(dirty);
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

function Notes(props: { log: MeetingLog; act: Act; onDirty: (dirty: boolean) => void }) {
  const { log, act, onDirty } = props;
  const t = useT(messages);
  return (
    <Section title={t("notes")} hint={log.canEdit ? t("notesHint") : undefined}>
      {log.canEdit ? (
        <NotesEditor log={log} act={act} onDirty={onDirty} />
      ) : log.notes ? (
        <p className="text-sm break-words whitespace-pre-wrap">{log.notes}</p>
      ) : (
        <p className="text-muted-foreground text-sm">{t("noNotes")}</p>
      )}
    </Section>
  );
}

/** `notesUnsaved`: adding a draft changes the log, so the unsaved notes could no longer be saved. */
function Drafts(props: { log: MeetingLog; act: Act; notesUnsaved: boolean }) {
  const { log, act, notesUnsaved } = props;
  const t = useT(messages);
  if (log.drafts.length === 0) return null;
  return (
    <Section title={t("drafts")} hint={notesUnsaved ? t("saveNotesFirst") : undefined}>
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
                disabled={notesUnsaved}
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
// Decisions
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
  useUnsavedInput(text.trim() !== "");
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
        readOnly={pending}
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

/** The AI model's suggestions: each one is added only when the person confirms it. */
function Suggest({ log, act }: { log: MeetingLog; act: Act }) {
  const t = useT(messages);
  const [pending, setPending] = useState(false);
  const [found, setFound] = useState<Suggestions | null>(null);
  const run = async () => {
    setPending(true);
    await attempt(async () => setFound(await act<Suggestions>("post", `/logs/${log.id}/suggestions`)));
    setPending(false);
  };
  const drop = (index: number) =>
    setFound((current) =>
      current ? { ...current, decisions: current.decisions.filter((_, i) => i !== index) } : current,
    );
  const empty = found !== null && found.decisions.length === 0;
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
                    (added) => added && drop(index),
                  )
                }
              >
                {t("add")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => drop(index)}>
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
      </AlertDescription>
    </Alert>
  );
}

function HistoryItem({ event }: { event: LogEvent }) {
  const t = useT(messages);
  const format = useFormatter();
  const action = event.action.replace(".", "_") as "log_created";
  // Long texts (the notes, the transcript) show their earlier version folded away; short ones inline.
  const long = LONG_LOG_ACTIONS.includes(event.action);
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

function History({ id }: { id: string }) {
  const t = useT(messages);
  const [open, setOpen] = useState(false);
  const query = useLogHistory(id, open);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="group">
          <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" aria-hidden />
          {t("history")}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {query.isPending ? (
          <LoadingState />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <ol className="mt-3 grid gap-3" aria-label={t("history")}>
            {query.data.map((event, index) => (
              <HistoryItem key={index} event={event} />
            ))}
          </ol>
        )}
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
          discardUnsavedInput();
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
  const { calm, toggle } = useCalmDetails();
  const query = useLog(id);
  const act = useMeetingAction();
  const [notesUnsaved, setNotesUnsaved] = useState(false);
  if (query.isPending) return <LoadingState />;
  if (!query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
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
      <ul hidden={calm} className="flex flex-wrap gap-2" aria-label={t("attendees")}>
        {log.attendees.map((attendee) => (
          <li key={attendee.email}>
            <Badge variant={attendee.internal ? "secondary" : "outline"} title={attendee.email}>
              {attendee.name}
              {attendee.internal ? null : <span className="text-muted-foreground">· {t("external")}</span>}
            </Badge>
          </li>
        ))}
      </ul>
      {!calm && <Previous log={log} />}
      {log.canEdit ? null : (
        <Alert>
          <AlertDescription>{t("readOnly")}</AlertDescription>
        </Alert>
      )}
      <Drafts log={log} act={act} notesUnsaved={notesUnsaved} />
      <Notes log={log} act={act} onDirty={setNotesUnsaved} />
      {log.canSuggest ? <Suggest log={log} act={act} /> : null}
      <Decisions log={log} act={act} />
      {toggle}
      <div hidden={calm} className="grid gap-6">
        <Transcript log={log} act={act} />
        <History key={log.id} id={log.id} />
      </div>
    </Page>
  );
}
