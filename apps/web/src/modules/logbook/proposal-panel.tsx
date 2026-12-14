import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Gavel,
  Lock,
  MessageCircleQuestion,
  Pencil,
  ThumbsUp,
  Trash2,
  UserPlus,
} from "lucide-react";
import { formatEntryRef, type PersonRef } from "@hub/shared/api/logbook";
import type { EntryDetail, ProposalView, ResponseItem } from "@hub/shared/api/proposals";
import { Alert, AlertDescription, AlertTitle } from "@meldgrove/ui/alert";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@meldgrove/ui/collapsible";
import { ConfirmDialog } from "@meldgrove/ui/confirm-dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@meldgrove/ui/field";
import { Input } from "@meldgrove/ui/input";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { OptionPicker } from "@/components/option-picker";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useAct, useOptions } from "./api";
import { FormDialog, TextField } from "./form-dialog";
import { messages } from "./messages";
import { PersonalDataCheckbox, PlainText, Section } from "./parts";

type Props = { entry: EntryDetail; proposal: ProposalView };

function When({ iso }: { iso: string }) {
  const format = useFormatter();
  return (
    <time dateTime={iso} title={format.dateTime(iso)}>
      {format.relative(iso)}
    </time>
  );
}

/** A dialog asking for a text, with the personal-data confirmation. */
function TextDialog(props: {
  trigger: ReactNode;
  title: string;
  description?: string;
  label: string;
  submitLabel: string;
  done: string;
  destructive?: boolean;
  optional?: boolean;
  onOpen?: () => void;
  children?: ReactNode;
  send: (text: string, personalDataConfirmed: boolean) => Promise<unknown>;
}) {
  const [text, setText] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  return (
    <FormDialog
      trigger={props.trigger}
      title={props.title}
      description={props.description}
      submitLabel={props.submitLabel}
      done={props.done}
      destructive={props.destructive}
      onOpen={() => {
        setText("");
        setConfirmed(false);
        props.onOpen?.();
      }}
      onSubmit={() => props.send(text, confirmed)}
    >
      {(problems) => (
        <>
          {props.children}
          <TextField
            label={props.label}
            value={text}
            onChange={setText}
            required={!props.optional}
            error={
              problems.fields.text ??
              problems.fields.rationale ??
              problems.fields.reason ??
              problems.fields.note
            }
          />
          <PersonalDataCheckbox
            checked={confirmed}
            onChange={setConfirmed}
            error={problems.fields.personalDataConfirmed}
          />
        </>
      )}
    </FormDialog>
  );
}

/** Shown in a dialog when a new version arrived after it opened; the server refuses the old one. */
function NewVersionNotice(props: { read: number; current: number }) {
  const t = useT(messages);
  if (props.current === props.read) return null;
  return (
    <Alert variant="destructive">
      <AlertTriangle />
      <AlertDescription>{t("newVersionWhileOpen", { number: props.current })}</AlertDescription>
    </Alert>
  );
}

function ResponseCard(props: { item: ResponseItem; badges?: ReactNode; children?: ReactNode }) {
  const t = useT(messages);
  return (
    <li className="bg-muted/40 grid gap-2 rounded-md border p-3">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="text-foreground font-medium">{props.item.person.name}</span>
        <When iso={props.item.createdAt} />
        <span>· {t("onVersion", { number: props.item.versionNumber })}</span>
        {props.badges}
      </div>
      {props.item.text ? <PlainText text={props.item.text} /> : null}
      {props.children}
    </li>
  );
}

function Draft({ entry, proposal }: Props) {
  const t = useT(messages);
  const act = useAct();
  const navigate = useNavigate();
  const [discarding, setDiscarding] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const ref = formatEntryRef(entry.number);
  return (
    <Alert>
      <Lock />
      <AlertTitle>{t("draftHint")}</AlertTitle>
      <AlertDescription className="grid gap-3">
        {proposal.submissionGaps.length > 0 ? (
          <div>
            <p className="font-medium">{t("gapsTitle")}</p>
            <ul className="list-disc pl-5">
              {proposal.submissionGaps.map((gap) => (
                <li key={gap}>{t(`gap_${gap}`)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/logbook/$ref/edit" params={{ ref }}>
              <Pencil />
              {t("editDraft")}
            </Link>
          </Button>
          <FormDialog
            trigger={
              <Button size="sm" disabled={proposal.submissionGaps.length > 0}>
                {t("submit")}
              </Button>
            }
            title={t("submit")}
            description={t("submitHint")}
            submitLabel={t("submit")}
            done={t("submitted")}
            onOpen={() => setConfirmed(false)}
            onSubmit={() =>
              act("post", `/proposals/${entry.id}/submit`, { personalDataConfirmed: confirmed })
            }
            // Gaps in the draft (decider, consent givers, impact…) show above the buttons.
            fields={["personalDataConfirmed"]}
          >
            {(problems) => (
              <PersonalDataCheckbox
                checked={confirmed}
                onChange={setConfirmed}
                error={problems.fields.personalDataConfirmed}
              />
            )}
          </FormDialog>
          <Button variant="ghost" size="sm" onClick={() => setDiscarding(true)}>
            <Trash2 />
            {t("discard")}
          </Button>
        </div>
        <ConfirmDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title={t("discardConfirm")}
          description={t("discardHint")}
          confirmLabel={t("discard")}
          destructive
          onConfirm={async () => {
            try {
              await act("delete", `/proposals/${entry.id}`);
              toast.success(t("discarded"));
              void navigate({ to: "/logbook" });
            } catch (error) {
              toast.error(errorMessage(error));
              throw error;
            }
          }}
        />
      </AlertDescription>
    </Alert>
  );
}

function Readiness({ entry, proposal }: Props) {
  const t = useT(messages);
  const format = useFormatter();
  const act = useAct();
  const ref = formatEntryRef(entry.number);
  const { readiness, permissions } = proposal;
  const isOpen = proposal.status === "feedback" || proposal.status === "objection_round";
  const [readVersion, setReadVersion] = useState(proposal.currentVersion);
  return (
    <Card className={readiness.ready ? "border-emerald-500/60" : undefined}>
      <CardHeader>
        <CardTitle>
          <h2 className="flex flex-wrap items-center gap-2">
            {readiness.ready ? t("ready") : t("readiness")}
            {readiness.ready && proposal.readySince ? (
              <span className="text-muted-foreground text-sm font-normal">
                {t("readySince", { date: format.dateTime(proposal.readySince) })}
              </span>
            ) : null}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul className="grid gap-1.5 text-sm">
          {readiness.criteria.map((criterion) => (
            <li key={criterion.key} className="flex items-start gap-2">
              {criterion.ok ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="✓" />
              ) : (
                <Circle className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-label="○" />
              )}
              <span>
                {t(`criterion_${criterion.key}`)}
                {criterion.total !== null ? (
                  <span className="text-muted-foreground">
                    {" "}
                    ({t("counted", { done: criterion.done ?? 0, total: criterion.total })})
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {isOpen ? (
          <div className="flex flex-wrap gap-2">
            {permissions.publish ? (
              <Button asChild>
                <Link to="/logbook/$ref/decide" params={{ ref }}>
                  <Gavel />
                  {t("decide")}
                </Link>
              </Button>
            ) : null}
            {permissions.reject ? (
              <TextDialog
                trigger={<Button variant="outline">{t("reject")}</Button>}
                title={t("reject")}
                description={t("rejectHint")}
                label={t("rejectionRationale")}
                submitLabel={t("reject")}
                done={t("rejected")}
                destructive
                onOpen={() => setReadVersion(proposal.currentVersion)}
                send={(text, personalDataConfirmed) =>
                  act("post", `/proposals/${entry.id}/reject`, {
                    rationale: text,
                    version: readVersion,
                    personalDataConfirmed,
                  })
                }
              >
                <NewVersionNotice read={readVersion} current={proposal.currentVersion} />
              </TextDialog>
            ) : null}
            {permissions.withdraw ? (
              <TextDialog
                trigger={<Button variant="ghost">{t("withdraw")}</Button>}
                title={t("withdraw")}
                description={t("withdrawHint")}
                label={t("withdrawalReason")}
                submitLabel={t("withdraw")}
                done={t("withdrawn")}
                destructive
                optional
                send={(text, personalDataConfirmed) =>
                  act("post", `/proposals/${entry.id}/withdraw`, { reason: text, personalDataConfirmed })
                }
              />
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Deadlines({ entry, proposal }: Props) {
  const t = useT(messages);
  const format = useFormatter();
  const act = useAct();
  const [deadline, setDeadline] = useState("");
  const { permissions } = proposal;
  const phase = proposal.status === "feedback" ? "feedback" : "objection";
  const canExtend =
    phase === "feedback" ? permissions.extendFeedbackDeadline : permissions.extendObjectionDeadline;
  const start = permissions.startObjectionRound;
  const isProposer = useMe().id === proposal.proposer.id;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("deadlines")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">{t("feedbackDeadline")}</dt>
          <dd>{format.date(proposal.feedbackDeadline)}</dd>
          <dt className="text-muted-foreground">{t("objectionDeadline")}</dt>
          <dd>
            {proposal.objectionDeadline
              ? format.date(proposal.objectionDeadline)
              : `${t("workingDays", { count: proposal.objectionPeriodDays })} (${t("afterStart")})`}
          </dd>
        </dl>
        <p className="text-muted-foreground text-xs">
          {t("deadlineHint", { zone: proposal.timeZone.replaceAll("_", " ") })}
        </p>
        <div className="flex flex-wrap gap-2">
          {proposal.status === "feedback" && isProposer ? (
            <Button
              size="sm"
              disabled={!start.ok}
              onClick={() =>
                void act("post", `/proposals/${entry.id}/objection-round`).then(
                  () => toast.success(t("started")),
                  (error: unknown) => toast.error(errorMessage(error)),
                )
              }
            >
              {t("startObjectionRound")}
            </Button>
          ) : null}
          {canExtend ? (
            <FormDialog
              trigger={
                <Button size="sm" variant="outline">
                  {t("extend")}
                </Button>
              }
              title={t("extend")}
              submitLabel={t("extend")}
              done={t("deadlineExtended")}
              onOpen={() => setDeadline("")}
              onSubmit={() => act("post", `/proposals/${entry.id}/deadline`, { phase, deadline })}
            >
              {(problems) => (
                <Field data-invalid={problems.fields.deadline ? true : undefined}>
                  <FieldLabel htmlFor="logbook-deadline">{t("newDeadline")}</FieldLabel>
                  <Input
                    id="logbook-deadline"
                    type="date"
                    required
                    value={deadline}
                    onChange={(event) => setDeadline(event.target.value)}
                  />
                  {problems.fields.deadline ? <FieldError>{problems.fields.deadline}</FieldError> : null}
                </Field>
              )}
            </FormDialog>
          ) : null}
        </div>
        {proposal.status === "feedback" && isProposer && !start.ok && start.code ? (
          <p className="text-muted-foreground text-xs">
            {t(`cannotStart_${start.code}` as "cannotStart_not_feedback")}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function PersonPicker(props: {
  label: string;
  ids: string[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const t = useT(messages);
  const people = useOptions().data?.people ?? [];
  const names = new Map(people.map((person) => [person.id, person.name]));
  return (
    <Field data-invalid={props.error ? true : undefined}>
      <FieldLabel>{props.label}</FieldLabel>
      <OptionPicker
        options={props.ids.map((id) => ({ value: id, label: names.get(id) ?? id }))}
        value={props.value ? [props.value] : []}
        onChange={(value) => props.onChange(value[0] ?? "")}
        placeholder={t("choose")}
        searchPlaceholder={t("searchPeople")}
        emptyText={t("nothingFound")}
        invalid={Boolean(props.error)}
      />
      {props.error ? <FieldError>{props.error}</FieldError> : null}
    </Field>
  );
}

function People({ entry, proposal }: Props) {
  const t = useT(messages);
  const act = useAct();
  const people = useOptions().data?.people ?? [];
  const names = new Map(people.map((person) => [person.id, person.name]));
  const [personId, setPersonId] = useState("");
  const [role, setRole] = useState<"consent_giver" | "feedback_giver">("feedback_giver");
  const [reason, setReason] = useState("");
  const [deciderId, setDeciderId] = useState("");
  const [replacementId, setReplacementId] = useState("");
  const [reversibilityReason, setReversibilityReason] = useState("");
  const [consentGiverIds, setConsentGiverIds] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const { permissions, choices } = proposal;
  const roleChoices = role === "consent_giver" ? choices.consentGivers : choices.feedbackGivers;
  const groups: { role: "consent_giver" | "feedback_giver"; title: string }[] = [
    ...(proposal.reversibility === "one_way"
      ? [{ role: "consent_giver" as const, title: t("consentGivers") }]
      : []),
    { role: "feedback_giver", title: t("feedbackGivers") },
  ];
  const canAdd = choices.feedbackGivers.length > 0 || choices.consentGivers.length > 0;
  const toOneWay = proposal.reversibility === "two_way";

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("people")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">{t("proposer")}</dt>
          <dd>{proposal.proposer.name}</dd>
          <dt className="text-muted-foreground">{t("decider")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {proposal.decider.name}
            {!proposal.decider.hasAccess ? <Badge variant="destructive">{t("state_no_access")}</Badge> : null}
            {proposal.deciderChange.ok ? (
              <FormDialog
                trigger={
                  <Button variant="link" size="sm" className="h-auto p-0">
                    {t("changeDecider")}
                  </Button>
                }
                title={t("changeDecider")}
                submitLabel={t("changeDecider")}
                done={t("deciderChanged")}
                onOpen={() => {
                  setDeciderId("");
                  setReason("");
                  setConfirmed(false);
                }}
                onSubmit={() =>
                  act("post", `/proposals/${entry.id}/decider`, {
                    deciderId,
                    reason: reason || null,
                    personalDataConfirmed: confirmed,
                  })
                }
              >
                {(problems) => (
                  <>
                    <PersonPicker
                      label={t("newDecider")}
                      ids={choices.deciders}
                      value={deciderId}
                      onChange={setDeciderId}
                      error={problems.fields.deciderId}
                    />
                    {proposal.deciderChange.reasonRequired ? (
                      <>
                        <TextField
                          label={t("reason")}
                          description={t("reasonRequired")}
                          value={reason}
                          onChange={setReason}
                          rows={2}
                          error={problems.fields.reason}
                        />
                        <PersonalDataCheckbox
                          checked={confirmed}
                          onChange={setConfirmed}
                          error={problems.fields.personalDataConfirmed}
                        />
                      </>
                    ) : null}
                  </>
                )}
              </FormDialog>
            ) : null}
          </dd>
        </dl>
        {groups.map((group) => {
          const listed = proposal.participants.filter((p) => p.role === group.role);
          return (
            <div key={group.role} className="grid gap-2">
              <h3 className="font-medium">{group.title}</h3>
              {listed.length === 0 ? (
                <p className="text-muted-foreground">{t("noOne")}</p>
              ) : (
                <ul className="grid gap-1.5">
                  {listed.map((participant) => (
                    <li key={participant.person.id} className="flex flex-wrap items-center gap-2">
                      <span>{participant.person.name}</span>
                      <Badge
                        variant={
                          participant.state === "objection" || participant.state === "no_access"
                            ? "destructive"
                            : participant.state === "go" || participant.state === "feedback_given"
                              ? "default"
                              : "outline"
                        }
                      >
                        {t(`state_${participant.state}`)}
                      </Badge>
                      {participant.removal.ok ? (
                        <FormDialog
                          trigger={
                            <Button variant="link" size="sm" className="text-muted-foreground h-auto p-0">
                              {t("remove")}
                            </Button>
                          }
                          title={t("removeTitle", { name: participant.person.name })}
                          submitLabel={t("remove")}
                          done={t("personRemoved")}
                          destructive
                          onOpen={() => {
                            setReason("");
                            setConfirmed(false);
                          }}
                          onSubmit={() =>
                            act("post", `/proposals/${entry.id}/participants/remove`, {
                              personId: participant.person.id,
                              role: participant.role,
                              reason: reason || null,
                              personalDataConfirmed: confirmed,
                            })
                          }
                        >
                          {(problems) =>
                            participant.removal.reasonRequired ? (
                              <>
                                <TextField
                                  label={t("reason")}
                                  description={t("reasonRequired")}
                                  value={reason}
                                  onChange={setReason}
                                  rows={2}
                                  error={problems.fields.reason}
                                />
                                <PersonalDataCheckbox
                                  checked={confirmed}
                                  onChange={setConfirmed}
                                  error={problems.fields.personalDataConfirmed}
                                />
                              </>
                            ) : null
                          }
                        </FormDialog>
                      ) : null}
                      {participant.replacements.length > 0 ? (
                        <FormDialog
                          trigger={
                            <Button variant="link" size="sm" className="text-muted-foreground h-auto p-0">
                              {t("replace")}
                            </Button>
                          }
                          title={t("replaceTitle", { name: participant.person.name })}
                          submitLabel={t("replace")}
                          done={t("replaced")}
                          onOpen={() => {
                            setReplacementId("");
                            setReason("");
                            setConfirmed(false);
                          }}
                          onSubmit={() =>
                            act("post", `/proposals/${entry.id}/participants/replace`, {
                              personId: participant.person.id,
                              replacementId,
                              reason,
                              personalDataConfirmed: confirmed,
                            })
                          }
                        >
                          {(problems) => (
                            <>
                              <PersonPicker
                                label={t("replacement")}
                                ids={participant.replacements}
                                value={replacementId}
                                onChange={setReplacementId}
                                error={problems.fields.replacementId}
                              />
                              <TextField
                                label={t("reason")}
                                description={t("reasonRequired")}
                                value={reason}
                                onChange={setReason}
                                rows={2}
                                required
                                error={problems.fields.reason}
                              />
                              <PersonalDataCheckbox
                                checked={confirmed}
                                onChange={setConfirmed}
                                error={problems.fields.personalDataConfirmed}
                              />
                            </>
                          )}
                        </FormDialog>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2">
          {permissions.manageParticipants && canAdd ? (
            <FormDialog
              trigger={
                <Button variant="outline" size="sm">
                  <UserPlus />
                  {t("addPerson")}
                </Button>
              }
              title={t("addPerson")}
              submitLabel={t("addPerson")}
              done={t("personAdded")}
              onOpen={() => {
                setPersonId("");
                setRole("feedback_giver");
              }}
              onSubmit={() => act("post", `/proposals/${entry.id}/participants`, { personId, role })}
            >
              {(problems) => (
                <>
                  {proposal.reversibility === "one_way" ? (
                    <Field>
                      <FieldLabel htmlFor="logbook-role">{t("role")}</FieldLabel>
                      <NativeSelect
                        id="logbook-role"
                        wrapperClassName="w-full"
                        value={role}
                        onChange={(event) => {
                          setRole(event.target.value as typeof role);
                          setPersonId("");
                        }}
                      >
                        <NativeSelectOption value="feedback_giver">{t("feedbackGiver")}</NativeSelectOption>
                        <NativeSelectOption value="consent_giver">{t("consentGiver")}</NativeSelectOption>
                      </NativeSelect>
                    </Field>
                  ) : null}
                  <PersonPicker
                    label={t("person")}
                    ids={roleChoices}
                    value={personId}
                    onChange={setPersonId}
                    error={problems.fields.personId}
                  />
                </>
              )}
            </FormDialog>
          ) : null}
          {permissions.changeReversibility ? (
            <FormDialog
              trigger={
                <Button variant="outline" size="sm">
                  {toOneWay ? t("makeOneWay") : t("makeTwoWay")}
                </Button>
              }
              title={toOneWay ? t("makeOneWay") : t("makeTwoWay")}
              description={toOneWay ? t("typeChangeOneWayHint") : t("typeChangeTwoWayHint")}
              submitLabel={toOneWay ? t("makeOneWay") : t("makeTwoWay")}
              done={t("typeChanged")}
              onOpen={() => {
                setReason("");
                setReversibilityReason("");
                setConsentGiverIds([]);
                setConfirmed(false);
              }}
              onSubmit={() =>
                act("post", `/proposals/${entry.id}/reversibility`, {
                  to: toOneWay ? "one_way" : "two_way",
                  reason,
                  reversibilityReason,
                  consentGiverIds,
                  personalDataConfirmed: confirmed,
                })
              }
            >
              {(problems) => (
                <>
                  <TextField
                    label={t("typeChangeReason")}
                    value={reason}
                    onChange={setReason}
                    rows={2}
                    required
                    error={problems.fields.reason}
                  />
                  {toOneWay ? (
                    <>
                      <TextField
                        label={t("reversibilityReason")}
                        description={t("reversibilityReasonHint")}
                        value={reversibilityReason}
                        onChange={setReversibilityReason}
                        rows={2}
                        required
                        error={problems.fields.reversibilityReason}
                      />
                      <Field data-invalid={problems.fields.consentGiverIds ? true : undefined}>
                        <FieldLabel>{t("consentGivers")}</FieldLabel>
                        <OptionPicker
                          multiple
                          options={choices.consentGiversForOneWay.map((id) => ({
                            value: id,
                            label: names.get(id) ?? id,
                          }))}
                          value={consentGiverIds}
                          onChange={setConsentGiverIds}
                          placeholder={t("choose")}
                          searchPlaceholder={t("searchPeople")}
                          emptyText={t("nothingFound")}
                          clearLabel={t("remove")}
                        />
                        <FieldDescription>{t("consentGiversHint")}</FieldDescription>
                        {problems.fields.consentGiverIds ? (
                          <FieldError>{problems.fields.consentGiverIds}</FieldError>
                        ) : null}
                      </Field>
                    </>
                  ) : null}
                  <PersonalDataCheckbox
                    checked={confirmed}
                    onChange={setConfirmed}
                    error={problems.fields.personalDataConfirmed}
                  />
                </>
              )}
            </FormDialog>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function Responses({ entry, proposal }: Props) {
  const t = useT(messages);
  const act = useAct();
  const me = useMe();
  const { permissions } = proposal;
  const respond =
    (kind: "question" | "feedback" | "objection") => (text: string, personalDataConfirmed: boolean) =>
      act("post", `/proposals/${entry.id}/responses`, { kind, text, personalDataConfirmed });
  const [goText, setGoText] = useState("");
  const [goConfirmed, setGoConfirmed] = useState(false);
  const [goVersion, setGoVersion] = useState(proposal.currentVersion);
  const empty =
    proposal.questions.length +
      proposal.feedback.length +
      proposal.objections.length +
      proposal.gos.length ===
    0;

  return (
    <Section
      id="logbook-responses"
      title={t("responses")}
      actions={
        <>
          {permissions.go ? (
            <FormDialog
              trigger={
                <Button size="sm">
                  <ThumbsUp />
                  {t("giveGo")}
                </Button>
              }
              title={t("goOn", { number: goVersion })}
              submitLabel={t("giveGo")}
              done={t("goGiven")}
              onOpen={() => {
                setGoText("");
                setGoConfirmed(false);
                setGoVersion(proposal.currentVersion);
              }}
              onSubmit={() =>
                act("post", `/proposals/${entry.id}/go`, {
                  version: goVersion,
                  text: goText || null,
                  personalDataConfirmed: goConfirmed,
                })
              }
            >
              {(problems) => (
                <>
                  <NewVersionNotice read={goVersion} current={proposal.currentVersion} />
                  <TextField
                    label={t("goComment")}
                    value={goText}
                    onChange={setGoText}
                    rows={2}
                    error={problems.fields.text}
                  />
                  {goText ? (
                    <PersonalDataCheckbox
                      checked={goConfirmed}
                      onChange={setGoConfirmed}
                      error={problems.fields.personalDataConfirmed}
                    />
                  ) : null}
                </>
              )}
            </FormDialog>
          ) : null}
          {permissions.object ? (
            <TextDialog
              trigger={
                <Button size="sm" variant="outline">
                  <AlertTriangle />
                  {t("object")}
                </Button>
              }
              title={t("object")}
              description={t("objectionHint")}
              label={t("textLabel")}
              submitLabel={t("object")}
              done={t("object")}
              send={respond("objection")}
            />
          ) : null}
          {permissions.giveFeedback ? (
            <TextDialog
              trigger={
                <Button size="sm" variant={permissions.go ? "outline" : "default"}>
                  {t("giveFeedback")}
                </Button>
              }
              title={t("giveFeedback")}
              label={t("textLabel")}
              submitLabel={t("giveFeedback")}
              done={t("giveFeedback")}
              send={respond("feedback")}
            />
          ) : null}
          {permissions.ask ? (
            <TextDialog
              trigger={
                <Button size="sm" variant="outline">
                  <MessageCircleQuestion />
                  {t("ask")}
                </Button>
              }
              title={t("ask")}
              label={t("question")}
              submitLabel={t("ask")}
              done={t("ask")}
              send={respond("question")}
            />
          ) : null}
          {permissions.withdrawGo ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void act("delete", `/proposals/${entry.id}/go`).then(
                  () => toast.success(t("withdrawGo")),
                  (error: unknown) => toast.error(errorMessage(error)),
                )
              }
            >
              {t("withdrawGo")}
            </Button>
          ) : null}
        </>
      }
    >
      {empty ? <p className="text-muted-foreground text-sm">{t("noResponses")}</p> : null}
      {proposal.objections.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("objections")}</h3>
          <ul className="grid gap-2">
            {proposal.objections.map((objection) => (
              <ResponseCard
                key={objection.id}
                item={objection}
                badges={
                  <>
                    {objection.open ? (
                      <Badge variant="outline">{t("open")}</Badge>
                    ) : (
                      <Badge variant="secondary">{t("resolved")}</Badge>
                    )}
                    {objection.blocking ? <Badge variant="destructive">{t("blocking")}</Badge> : null}
                  </>
                }
              >
                {objection.resolutionNote ? (
                  <p className="text-muted-foreground text-xs">{objection.resolutionNote}</p>
                ) : null}
                {objection.mayResolve && objection.open ? (
                  <ResolveButton entryId={entry.id} responseId={objection.id} />
                ) : null}
              </ResponseCard>
            ))}
          </ul>
        </div>
      ) : null}
      {proposal.questions.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("questions")}</h3>
          <ul className="grid gap-2">
            {proposal.questions.map((question) => (
              <ResponseCard key={question.id} item={question}>
                {question.answer ? (
                  <div className="border-primary/40 grid gap-1 border-l-2 pl-3">
                    <span className="text-muted-foreground text-xs">
                      {question.answer.person.name} · <When iso={question.answer.createdAt} />
                    </span>
                    <PlainText text={question.answer.text} />
                  </div>
                ) : permissions.answer && me.id === proposal.proposer.id ? (
                  <AnswerButton entryId={entry.id} questionId={question.id} />
                ) : null}
              </ResponseCard>
            ))}
          </ul>
        </div>
      ) : null}
      {proposal.feedback.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("feedback")}</h3>
          <ul className="grid gap-2">
            {proposal.feedback.map((item) => (
              <ResponseCard key={item.id} item={item} />
            ))}
          </ul>
        </div>
      ) : null}
      {proposal.gos.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("gos")}</h3>
          <ul className="grid gap-2">
            {proposal.gos.map((go) => (
              <ResponseCard
                key={go.id}
                item={go}
                badges={
                  go.withdrawnAt ? (
                    <Badge variant="secondary">{t("withdrawGo")}</Badge>
                  ) : go.current ? (
                    <Badge>{t("state_go")}</Badge>
                  ) : (
                    <Badge variant="outline">{t("olderVersion")}</Badge>
                  )
                }
              />
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  );
}

function AnswerButton(props: { entryId: string; questionId: string }) {
  const t = useT(messages);
  const act = useAct();
  return (
    <TextDialog
      trigger={
        <Button size="sm" variant="outline" className="justify-self-start">
          {t("answer")}
        </Button>
      }
      title={t("answer")}
      label={t("yourAnswer")}
      submitLabel={t("answer")}
      done={t("answer")}
      send={(text, personalDataConfirmed) =>
        act("post", `/proposals/${props.entryId}/answers`, {
          questionId: props.questionId,
          text,
          personalDataConfirmed,
        })
      }
    />
  );
}

function ResolveButton(props: { entryId: string; responseId: string }) {
  const t = useT(messages);
  const act = useAct();
  return (
    <TextDialog
      trigger={
        <Button size="sm" variant="outline" className="justify-self-start">
          {t("resolve")}
        </Button>
      }
      title={t("resolve")}
      label={t("resolveNote")}
      submitLabel={t("resolve")}
      done={t("resolved")}
      optional
      send={(text, personalDataConfirmed) =>
        act("post", `/proposals/${props.entryId}/objections/${props.responseId}/resolve`, {
          note: text || null,
          personalDataConfirmed,
        })
      }
    />
  );
}

function Versions({ entry, proposal }: Props) {
  const t = useT(messages);
  const act = useAct();
  const format = useFormatter();
  const current = proposal.versions.at(-1);
  const older = proposal.versions.slice(0, -1).reverse();
  const [text, setText] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  return (
    <Section
      id="logbook-proposal"
      title={
        <>
          {t("proposalText")}{" "}
          <span className="text-muted-foreground text-sm font-normal">
            {t("version", { number: proposal.currentVersion })}
          </span>
        </>
      }
      actions={
        proposal.permissions.newVersion ? (
          <FormDialog
            trigger={
              <Button size="sm" variant="outline">
                <Pencil />
                {t("newVersion")}
              </Button>
            }
            title={t("newVersion")}
            description={t("newVersionHint")}
            submitLabel={t("newVersion")}
            done={t("versionAdded", { number: proposal.currentVersion + 1 })}
            onOpen={() => {
              setText(current?.text ?? "");
              setChangeNote("");
              setConfirmed(false);
            }}
            onSubmit={() =>
              act("post", `/proposals/${entry.id}/versions`, {
                proposalText: text,
                changeNote: changeNote || null,
                personalDataConfirmed: confirmed,
              })
            }
          >
            {(problems) => (
              <>
                <TextField
                  label={t("proposalText")}
                  value={text}
                  onChange={setText}
                  rows={8}
                  required
                  error={problems.fields.proposalText}
                />
                <TextField
                  label={t("changeNote")}
                  value={changeNote}
                  onChange={setChangeNote}
                  rows={2}
                  error={problems.fields.changeNote}
                />
                <PersonalDataCheckbox
                  checked={confirmed}
                  onChange={setConfirmed}
                  error={problems.fields.personalDataConfirmed}
                />
              </>
            )}
          </FormDialog>
        ) : null
      }
    >
      <Card className="py-4">
        <CardContent className="grid gap-2 px-4">
          {current?.text ? (
            <PlainText text={current.text} />
          ) : (
            <p className="text-muted-foreground text-sm">—</p>
          )}
          {current && current.number > 1 && current.changeNote ? (
            <p className="text-muted-foreground text-xs">
              {t("changeNote")}: {current.changeNote}
            </p>
          ) : null}
        </CardContent>
      </Card>
      {older.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="link" size="sm" className="h-auto justify-self-start p-0">
              {t("versions")} ({proposal.versions.length})
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="grid gap-2 pt-2">
            {older.map((version) => (
              <Card key={version.id} className="py-3">
                <CardContent className="grid gap-1 px-4">
                  <p className="text-muted-foreground text-xs">
                    {t("version", { number: version.number })} · {version.author.name} ·{" "}
                    {format.dateTime(version.createdAt)}
                    {version.changeNote ? ` · ${version.changeNote}` : ""}
                  </p>
                  <PlainText text={version.text} />
                </CardContent>
              </Card>
            ))}
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </Section>
  );
}

/** The proposal part of an entry page: the text, the people, the deadlines, the responses and what the viewer may do. */
export function ProposalPanel({ entry, proposal }: Props) {
  const t = useT(messages);
  const isOpen = proposal.status === "feedback" || proposal.status === "objection_round";
  return (
    <div className="grid gap-6">
      {proposal.status === "draft" ? <Draft entry={entry} proposal={proposal} /> : null}
      {/* Without a summary of its own, the summary at the top is the question already. */}
      {entry.summary.trim() !== proposal.question.trim() ? (
        <Section id="logbook-question" title={t("question")}>
          <p className="text-base">{proposal.question}</p>
        </Section>
      ) : null}
      <Versions entry={entry} proposal={proposal} />
      {isOpen ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Readiness entry={entry} proposal={proposal} />
          <Deadlines entry={entry} proposal={proposal} />
        </div>
      ) : null}
      <People entry={entry} proposal={proposal} />
      {proposal.status !== "draft" ? <Responses entry={entry} proposal={proposal} /> : null}
    </div>
  );
}

export type { PersonRef };
