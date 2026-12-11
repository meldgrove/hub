import { useId, type ReactNode } from "react";
import { Controller, type FieldValues, type Path, type UseFormReturn } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/ui/components/field";
import { Input } from "@/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { OptionPicker, type PickerOption } from "@/ui/components/option-picker";
import { Textarea } from "@/ui/components/textarea";
import { useT } from "@/i18n";
import { ApiError, errorMessage } from "@/lib/api";
import { applyServerErrors, firstMessage } from "@/lib/validation";
import { messages } from "./messages";

/** react-hook-form fields of the projects' forms: label, control, hint and message. */
type Base<V extends FieldValues, O> = {
  form: UseFormReturn<V, unknown, O>;
  name: Path<V>;
  label: string;
  description?: ReactNode;
  required?: boolean;
};

/**
 * Shows the field messages of a failed request next to the fields and returns
 * the message to show above the buttons, if any.
 */
export function problemOf<V extends FieldValues, O>(form: UseFormReturn<V, unknown, O>, error: unknown) {
  const unmatched = applyServerErrors(form, error);
  if (!(error instanceof ApiError) || !error.fields || Object.keys(error.fields).length === 0)
    return errorMessage(error);
  return unmatched.length > 0 ? unmatched.join(" ") : null;
}

function Shell(props: {
  id: string;
  label: string;
  description?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <Field data-invalid={props.error ? true : undefined}>
      <FieldLabel htmlFor={props.id}>{props.label}</FieldLabel>
      {props.children}
      {props.description ? <FieldDescription>{props.description}</FieldDescription> : null}
      {props.error ? <FieldError>{props.error}</FieldError> : null}
    </Field>
  );
}

const errorOf = <V extends FieldValues, O>(form: UseFormReturn<V, unknown, O>, name: Path<V>) =>
  firstMessage(form.getFieldState(name, form.formState).error);

export function TextField<V extends FieldValues, O>(props: Base<V, O> & { type?: "text" | "date" }) {
  const id = useId();
  const error = errorOf(props.form, props.name);
  return (
    <Shell id={id} label={props.label} description={props.description} error={error}>
      <Input
        id={id}
        type={props.type ?? "text"}
        aria-invalid={error ? true : undefined}
        aria-required={props.required ? true : undefined}
        {...props.form.register(props.name)}
      />
    </Shell>
  );
}

export function TextAreaField<V extends FieldValues, O>(props: Base<V, O> & { rows?: number }) {
  const id = useId();
  const error = errorOf(props.form, props.name);
  return (
    <Shell id={id} label={props.label} description={props.description} error={error}>
      <Textarea
        id={id}
        rows={props.rows ?? 4}
        aria-invalid={error ? true : undefined}
        aria-required={props.required ? true : undefined}
        {...props.form.register(props.name)}
      />
    </Shell>
  );
}

export function SelectField<V extends FieldValues, O>(props: Base<V, O> & { options: PickerOption[] }) {
  const id = useId();
  const error = errorOf(props.form, props.name);
  return (
    <Shell id={id} label={props.label} description={props.description} error={error}>
      <NativeSelect
        id={id}
        wrapperClassName="w-full"
        aria-invalid={error ? true : undefined}
        {...props.form.register(props.name)}
      >
        {props.options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Shell>
  );
}

/** A searchable choice of people or teams: one id ("" for none), or a list with `multiple`. */
export function PickerField<V extends FieldValues, O>(
  props: Base<V, O> & { options: PickerOption[]; multiple?: boolean; clearable?: boolean },
) {
  const t = useT(messages);
  const id = useId();
  const error = errorOf(props.form, props.name);
  return (
    <Shell id={id} label={props.label} description={props.description} error={error}>
      <Controller
        control={props.form.control}
        name={props.name}
        render={({ field }) => {
          const value: unknown = field.value;
          const list = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
          return (
            <OptionPicker
              id={id}
              multiple={props.multiple}
              options={props.options}
              value={list}
              onChange={(next) => field.onChange(props.multiple ? next : (next[0] ?? ""))}
              placeholder={props.multiple ? t("choose") : t("nobody")}
              searchPlaceholder={t("searchOptions")}
              emptyText={t("nothingFound")}
              clearLabel={props.multiple || props.clearable ? t("clear") : undefined}
              invalid={Boolean(error)}
            />
          );
        }}
      />
    </Shell>
  );
}
