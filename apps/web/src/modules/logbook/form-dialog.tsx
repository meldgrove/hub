import { useId, useState, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@meldgrove/ui/alert";
import { Button } from "@meldgrove/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@meldgrove/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@meldgrove/ui/field";
import { Spinner } from "@meldgrove/ui/spinner";
import { Textarea } from "@meldgrove/ui/textarea";
import { useUnsavedInput } from "@/app/unsaved-input";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { ApiError, errorMessage } from "@/lib/api";

/** The messages of a failed request, by field and in general. */
export type Problems = { message: string | null; fields: Record<string, string> };
const NO_PROBLEMS: Problems = { message: null, fields: {} };

export function problemsOf(error: unknown): Problems {
  if (error instanceof ApiError && error.fields && Object.keys(error.fields).length > 0)
    return { message: null, fields: error.fields };
  return { message: errorMessage(error), fields: {} };
}

/**
 * A dialog with a small form for one action. `onSubmit` sends the request;
 * field messages of a refused request show next to their fields (`problems`),
 * other messages above the buttons. On success the dialog closes with `done`
 * as a toast.
 */
export function FormDialog(props: {
  trigger: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  submitLabel: ReactNode;
  done: string;
  destructive?: boolean;
  onSubmit: () => Promise<unknown>;
  onOpen?: () => void;
  /** The fields `children` show messages for; default FIELDS_SHOWN. */
  fields?: readonly string[];
  children?: (problems: Problems) => ReactNode;
}) {
  const tc = useT(common);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  useUnsavedInput(open && typed);
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  const shown = props.fields ? new Set(props.fields) : FIELDS_SHOWN;
  const unmatched = Object.entries(problems.fields)
    .filter(([key]) => !shown.has(key))
    .map(([, message]) => message);
  const submit = async () => {
    setPending(true);
    setProblems(NO_PROBLEMS);
    try {
      await props.onSubmit();
      toast.success(props.done);
      setOpen(false);
    } catch (error) {
      setProblems(problemsOf(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (next) {
          setProblems(NO_PROBLEMS);
          setTyped(false);
          props.onOpen?.();
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>{props.trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <form
          className="grid gap-4"
          onChange={() => setTyped(true)}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            {props.description ? <DialogDescription>{props.description}</DialogDescription> : null}
          </DialogHeader>
          {props.children?.(problems)}
          {problems.message || unmatched.length > 0 ? (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>
                {[problems.message, ...unmatched].filter(Boolean).join(" ")}
              </AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" variant={props.destructive ? "destructive" : "default"} disabled={pending}>
              {pending ? <Spinner /> : null}
              {props.submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Fields the dialogs show messages for next to the input; others go above the buttons. */
const FIELDS_SHOWN = new Set([
  "text",
  "proposalText",
  "changeNote",
  "reason",
  "note",
  "deadline",
  "personId",
  "replacementId",
  "deciderId",
  "consentGiverIds",
  "reversibilityReason",
  "personalDataConfirmed",
  "impact",
  "rationale",
  "name",
]);

/** A labelled text area in a dialog. */
export function TextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  description?: string;
  rows?: number;
  required?: boolean;
}) {
  const id = useId();
  return (
    <Field data-invalid={props.error ? true : undefined}>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <Textarea
        id={id}
        rows={props.rows ?? 4}
        value={props.value}
        required={props.required}
        aria-invalid={props.error ? true : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.description ? <FieldDescription>{props.description}</FieldDescription> : null}
      {props.error ? <FieldError>{props.error}</FieldError> : null}
    </Field>
  );
}
