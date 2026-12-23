import {
  cloneElement,
  createContext,
  Fragment,
  useCallback,
  useContext,
  useId,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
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
} from "@meldgrove/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@meldgrove/ui/field";
import { Spinner } from "@meldgrove/ui/spinner";
import { Textarea } from "@meldgrove/ui/textarea";
import { useUnsavedInput } from "@/app/unsaved-input";
import { useT } from "@/i18n";
import { common } from "@/i18n/common";
import { ApiError, errorMessage } from "@/lib/api";

/** The messages of a failed request, by field and in general. */
type Problems = { message: string | null; fields: Record<string, string> };
const NO_PROBLEMS: Problems = { message: null, fields: {} };

function problemsOf(error: unknown): Problems {
  if (error instanceof ApiError && error.fields && Object.keys(error.fields).length > 0)
    return { message: null, fields: error.fields };
  return { message: errorMessage(error), fields: {} };
}

/** What the fields of a dialog work with: its values and the messages of a refused request. */
export type DialogForm<V> = {
  values: V;
  set: (change: Partial<V>) => void;
  /**
   * The message about a field; one nobody asks for shows above the buttons.
   * Ask while rendering the dialog's children, not in a component of them:
   * that renders later, and the message would show in both places.
   */
  problem: (field: string) => string | undefined;
};

type FormProps<V> = {
  title: ReactNode;
  description?: ReactNode;
  submitLabel: ReactNode;
  done: string;
  destructive?: boolean;
  /** The values each opening starts with. */
  initial: V;
  /** Sends the request with the values. */
  onSubmit: (values: V) => Promise<unknown>;
  children?: (form: DialogForm<V>) => ReactNode;
};

const OpenFormContext = createContext<((form: ReactElement) => void) | null>(null);

/**
 * The place of a page's open dialog. It stands above everything the page
 * reads again, so a dialog stays with the text typed in it when its button
 * goes, e.g. because someone else moved the proposal on.
 */
export function FormDialogs({ children }: { children: ReactNode }) {
  const [form, setForm] = useState<{ number: number; element: ReactElement } | null>(null);
  const open = useCallback(
    (element: ReactElement) => setForm((last) => ({ number: (last?.number ?? 0) + 1, element })),
    [],
  );
  return (
    <OpenFormContext value={open}>
      {children}
      {form ? <Fragment key={form.number}>{form.element}</Fragment> : null}
    </OpenFormContext>
  );
}

/**
 * A button (`trigger`) and the dialog with a small form for one action that
 * it opens, inside `FormDialogs`. The dialog keeps what it was opened with,
 * such as the version read: only the server decides whether the action is
 * still possible, and a refusal leaves the values in place. On success the
 * dialog closes with `done` as a toast.
 */
export function FormDialog<V>({
  trigger,
  ...form
}: FormProps<V> & { trigger: ReactElement<ComponentProps<"button">> }) {
  const open = useContext(OpenFormContext);
  if (!open) throw new Error("FormDialog needs FormDialogs around it");
  return cloneElement(trigger, {
    "aria-haspopup": "dialog",
    onClick: (event) => open(<OpenForm {...form} openedBy={event.currentTarget} />),
  });
}

function OpenForm<V>(props: FormProps<V> & { openedBy: HTMLElement }) {
  const tc = useT(common);
  const [open, setOpen] = useState(true);
  const [values, setValues] = useState(props.initial);
  const [typed, setTyped] = useState(false);
  useUnsavedInput(open && typed);
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  const shown = new Set<string>();
  const children = props.children?.({
    values,
    set: (change) => {
      setTyped(true);
      setValues((current) => ({ ...current, ...change }));
    },
    problem: (field) => {
      if (problems.fields[field]) shown.add(field);
      return problems.fields[field];
    },
  });
  const unmatched = Object.entries(problems.fields)
    .filter(([key]) => !shown.has(key))
    .map(([, message]) => message);
  const submit = async () => {
    setPending(true);
    setProblems(NO_PROBLEMS);
    try {
      await props.onSubmit(values);
      toast.success(props.done);
      setOpen(false);
    } catch (error) {
      setProblems(problemsOf(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => (pending ? undefined : setOpen(next))}>
      <DialogContent className="sm:max-w-xl" onCloseAutoFocus={() => props.openedBy.focus()}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            {props.description ? <DialogDescription>{props.description}</DialogDescription> : null}
          </DialogHeader>
          {/* What is typed while sending would be lost when the dialog closes. */}
          <fieldset className="contents" disabled={pending}>
            {children}
          </fieldset>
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
