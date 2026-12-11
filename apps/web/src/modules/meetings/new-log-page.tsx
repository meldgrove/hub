import { useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { TITLE_MAX, type LogRef } from "@hub/shared/api/meetings";
import { Alert, AlertDescription } from "@/ui/components/alert";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Field, FieldDescription, FieldLabel } from "@/ui/components/field";
import { Input } from "@/ui/components/input";
import { OptionPicker } from "@/ui/components/option-picker";
import { Page, PageHeader } from "@/ui/components/page";
import { Spinner } from "@/ui/components/spinner";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useMeetingAction, usePeople } from "./api";
import { messages } from "./messages";

const pad = (value: number) => String(value).padStart(2, "0");
const todayHere = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** A log for a meeting that isn't in the calendar: a phone call, a chat in the hallway. */
export function NewLogPage() {
  const t = useT(messages);
  const me = useMe();
  const people = usePeople();
  const act = useMeetingAction();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(todayHere);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [attendeeIds, setAttendeeIds] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const options = (people.data?.items ?? [])
    .filter((person) => person.id !== me.id)
    .map((person) => ({ value: person.id, label: person.name, hint: person.email }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    setPending(true);
    try {
      const created = await act<LogRef>("post", "/logs", {
        title,
        // The browser's clock: the times the person typed.
        startsAt: new Date(`${date}T${start}`).toISOString(),
        endsAt: new Date(`${date}T${end}`).toISOString(),
        attendeeIds,
      });
      await navigate({ to: "/meetings/$id", params: { id: created.id } });
    } catch (error) {
      setProblem(errorMessage(error));
      setPending(false);
    }
  };

  return (
    <Page className="max-w-2xl">
      <PageHeader title={t("newLogTitle")} description={t("newLogDescription")} />
      <form onSubmit={(event) => void submit(event)}>
        <Card>
          <CardContent className="grid gap-5">
            {problem ? (
              <Alert variant="destructive">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            ) : null}
            <Field>
              <FieldLabel htmlFor="log-title">{t("logTitle")}</FieldLabel>
              <Input
                id="log-title"
                value={title}
                required
                maxLength={TITLE_MAX}
                onChange={(event) => setTitle(event.target.value)}
              />
            </Field>
            <div className="grid gap-5 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="log-date">{t("date")}</FieldLabel>
                <Input
                  id="log-date"
                  type="date"
                  value={date}
                  required
                  onChange={(event) => setDate(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="log-start">{t("start")}</FieldLabel>
                <Input
                  id="log-start"
                  type="time"
                  value={start}
                  required
                  onChange={(event) => setStart(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="log-end">{t("end")}</FieldLabel>
                <Input
                  id="log-end"
                  type="time"
                  value={end}
                  required
                  onChange={(event) => setEnd(event.target.value)}
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="log-attendees">{t("attendees")}</FieldLabel>
              <OptionPicker
                id="log-attendees"
                multiple
                options={options}
                value={attendeeIds}
                onChange={setAttendeeIds}
                placeholder={t("choosePeople")}
                searchPlaceholder={t("searchPeople")}
                emptyText={t("noPeople")}
              />
              <FieldDescription>{t("attendeesHint")}</FieldDescription>
            </Field>
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? <Spinner /> : null}
                {t("create")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </Page>
  );
}
