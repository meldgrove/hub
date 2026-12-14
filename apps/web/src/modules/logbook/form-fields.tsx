import { useEffect, useId, useState, type ReactNode } from "react";
import { formatEntryRef } from "@hub/shared/api/logbook";
import { Controller, type FieldValues, type Path, type UseFormReturn } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@meldgrove/ui/field";
import { Input } from "@meldgrove/ui/input";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { OptionPicker, type PickerOption } from "@/components/option-picker";
import { Textarea } from "@meldgrove/ui/textarea";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { ApiError, errorMessage } from "@/lib/api";
import { applyServerErrors, firstMessage } from "@/lib/validation";
import { useOptions, usePicker } from "./api";
import { messages } from "./messages";
import { PersonalDataCheckbox } from "./parts";

/**
 * Shows the field messages of a failed request next to the fields and returns
 * the message to show above the buttons, if any: also those of `hidden`
 * values, which the form keeps without showing a field.
 */
export function problemOf<V extends FieldValues, O>(
  form: UseFormReturn<V, unknown, O>,
  error: unknown,
  hidden: readonly Path<V>[] = [],
): string | null {
  const unmatched = applyServerErrors(form, error);
  if (!(error instanceof ApiError) || !error.fields || Object.keys(error.fields).length === 0)
    return errorMessage(error);
  const fields = error.fields;
  const messages = [...unmatched, ...hidden.flatMap((name) => fields[name] ?? [])];
  return messages.length > 0 ? messages.join(" ") : null;
}

/** react-hook-form fields of the Logbook forms: label, control, hint and message. */
type Base<V extends FieldValues, O> = {
  form: UseFormReturn<V, unknown, O>;
  name: Path<V>;
  label: string;
  description?: ReactNode;
  required?: boolean;
};

function useError<V extends FieldValues, O>(form: UseFormReturn<V, unknown, O>, name: Path<V>) {
  return firstMessage(form.getFieldState(name, form.formState).error);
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

export function TextInputField<V extends FieldValues, O>(
  props: Base<V, O> & {
    type?: "text" | "date" | "number";
    min?: number | string;
    max?: number | string;
    valueAsNumber?: boolean;
  },
) {
  const id = useId();
  const error = useError(props.form, props.name);
  return (
    <Shell id={id} label={props.label} description={props.description} error={error}>
      <Input
        id={id}
        type={props.type ?? "text"}
        min={props.min}
        max={props.max}
        aria-invalid={error ? true : undefined}
        aria-required={props.required ? true : undefined}
        {...(props.valueAsNumber
          ? props.form.register(props.name, { valueAsNumber: true })
          : props.form.register(props.name))}
      />
    </Shell>
  );
}

export function TextAreaField<V extends FieldValues, O>(props: Base<V, O> & { rows?: number }) {
  const id = useId();
  const error = useError(props.form, props.name);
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
  const error = useError(props.form, props.name);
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

/**
 * A searchable choice. With `multiple` the value is a list of ids, otherwise
 * one id or "" for none.
 */
export function PickerField<V extends FieldValues, O>(
  props: Base<V, O> & {
    options: PickerOption[];
    multiple?: boolean;
    labels?: Record<string, string>;
    searchPlaceholder?: string;
    onSearch?: (query: string) => void;
    disabled?: boolean;
    /** A single choice that may be left empty shows a "Clear" link. */
    clearable?: boolean;
  },
) {
  const t = useT(messages);
  const id = useId();
  const error = useError(props.form, props.name);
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
              labels={props.labels}
              value={list}
              onChange={(next) => field.onChange(props.multiple ? next : (next[0] ?? ""))}
              placeholder={props.multiple ? t("choose") : t("none")}
              searchPlaceholder={props.searchPlaceholder ?? t("searchOptions")}
              emptyText={t("nothingFound")}
              clearLabel={props.multiple || props.clearable ? t("clear") : undefined}
              onSearch={props.onSearch}
              invalid={Boolean(error)}
              disabled={props.disabled}
            />
          );
        }}
      />
    </Shell>
  );
}

/** The "no personal data" confirmation as a form field named `personalDataConfirmed`. */
export function PersonalDataField<V extends FieldValues, O>(props: { form: UseFormReturn<V, unknown, O> }) {
  const name = "personalDataConfirmed" as Path<V>;
  const error = useError(props.form, name);
  return (
    <Controller
      control={props.form.control}
      name={name}
      render={({ field }) => (
        <PersonalDataCheckbox checked={field.value === true} onChange={field.onChange} error={error} />
      )}
    />
  );
}

/** The links textarea: one address per line, sent as a list. */
export function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Form values with `links` as text, turned into the list the API takes. */
export function withLinkList(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const links = (value as { links?: unknown }).links;
  return typeof links === "string" ? { ...value, links: linesOf(links) } : value;
}

/** Teams, tags and people of the options as picker options; inactive ones only when already chosen. */
export function useChoices() {
  const options = useOptions().data;
  const me = useMe();
  const teams = options?.teams ?? [];
  const tags = options?.tags ?? [];
  const people = options?.people ?? [];
  const teamLabels = Object.fromEntries(teams.map((team) => [team.id, team.name]));
  const tagLabels = Object.fromEntries(tags.map((tag) => [tag.id, tag.name]));
  const personLabels = Object.fromEntries(people.map((person) => [person.id, person.name]));
  return {
    loaded: Boolean(options),
    today: options?.today ?? "",
    meId: me.id,
    ownerTeamIds: options?.ownerTeamIds ?? [],
    ownerTeams: teams
      .filter((team) => options?.ownerTeamIds.includes(team.id))
      .map((team) => ({ value: team.id, label: team.name })),
    teams: teams.filter((team) => team.active).map((team) => ({ value: team.id, label: team.name })),
    tags: tags.filter((tag) => tag.active).map((tag) => ({ value: tag.id, label: tag.name })),
    people: people.map((person) => ({ value: person.id, label: person.name })),
    others: people
      .filter((person) => person.id !== me.id)
      .map((person) => ({ value: person.id, label: person.name })),
    teamLabels,
    tagLabels,
    personLabels,
  };
}

type Linked = { id: string; number: number; title: string };

/** Related entries or the replaced decision, searched on the server. */
export function EntryPickerField<V extends FieldValues, O>(
  props: Base<V, O> & { multiple?: boolean; supersedable?: boolean; exclude?: string; initial: Linked[] },
) {
  const t = useT(messages);
  const [query, setQuery] = useState("");
  const [known, setKnown] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      props.initial.map((entry) => [entry.id, `${formatEntryRef(entry.number)} ${entry.title}`]),
    ),
  );
  const picker = usePicker(query, Boolean(props.supersedable), props.exclude, true);
  const options = (picker.data?.items ?? []).map((entry) => ({
    value: entry.id,
    label: `${formatEntryRef(entry.number)} ${entry.title}`,
  }));
  // Remember the titles of entries seen in results, so chosen ones keep their label after the next search.
  useEffect(() => {
    const items = picker.data?.items;
    if (!items?.length) return;
    setKnown((current) => ({
      ...current,
      ...Object.fromEntries(
        items.map((entry) => [entry.id, `${formatEntryRef(entry.number)} ${entry.title}`]),
      ),
    }));
  }, [picker.data]);
  return (
    <PickerField
      form={props.form}
      name={props.name}
      label={props.label}
      description={props.description}
      multiple={props.multiple}
      options={options}
      labels={known}
      clearable
      searchPlaceholder={t("searchEntries")}
      onSearch={setQuery}
    />
  );
}
