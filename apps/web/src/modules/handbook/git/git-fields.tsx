import { Plus, X } from "lucide-react";
import { MAX_GIT_RULES } from "@hub/shared/api/handbook/git";
import { Button } from "@/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/ui/components/field";
import { Input } from "@/ui/components/input";
import { useT } from "@/i18n";
import { messages } from "./messages";
import { ruleRow, ruleValues, type GitForm, type RuleRow } from "./rules";

/** A row that counts as a rule: the API numbers its errors among these only. */
const used = (row: RuleRow) => Boolean(row.key.trim()) || ruleValues(row.values).length > 0;

/** The include or exclude rules: rows of a frontmatter key and its values. */
function RuleList(props: {
  list: "include" | "exclude";
  rows: RuleRow[];
  onChange: (rows: RuleRow[]) => void;
  /** The API's field errors, with `prefix` before their keys (e.g. "git."). */
  errors: Record<string, string>;
  prefix: string;
}) {
  const t = useT(messages);
  const label = props.list === "include" ? t("include") : t("exclude");
  const listError = props.errors[`${props.prefix}${props.list}`];
  const update = (id: string, change: Partial<RuleRow>) =>
    props.onChange(props.rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  // The API numbers the rules without the empty rows.
  let counted = 0;
  const indices = props.rows.map((row) => (used(row) ? counted++ : null));
  const errorOf = (position: number, field: "key" | "values") =>
    indices[position] === null
      ? undefined
      : props.errors[`${props.prefix}${props.list}.${indices[position]}.${field}`];
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{label}</p>
      {props.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {props.list === "include" ? t("noInclude") : t("noExclude")}
        </p>
      ) : (
        <div className="grid gap-2">
          <div
            aria-hidden
            className="text-muted-foreground hidden grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.25rem] gap-2 text-xs sm:grid"
          >
            <span>{t("key")}</span>
            <span>{t("values")}</span>
          </div>
          {props.rows.map((row, position) => {
            const keyError = errorOf(position, "key");
            const valuesError = errorOf(position, "values");
            const number = position + 1;
            return (
              <div key={row.id} className="grid gap-1">
                <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.25rem] items-start gap-2">
                  <Input
                    aria-label={`${label} ${number}: ${t("key")}`}
                    value={row.key}
                    maxLength={100}
                    placeholder={t("keyPlaceholder")}
                    className="font-mono"
                    aria-invalid={Boolean(keyError)}
                    onChange={(event) => update(row.id, { key: event.target.value })}
                  />
                  <Input
                    aria-label={`${label} ${number}: ${t("values")}`}
                    value={row.values}
                    placeholder={t("valuesPlaceholder")}
                    aria-invalid={Boolean(valuesError)}
                    onChange={(event) => update(row.id, { values: event.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`${label}: ${t("removeRule", { number })}`}
                    onClick={() => props.onChange(props.rows.filter((other) => other.id !== row.id))}
                  >
                    <X />
                  </Button>
                </div>
                {keyError || valuesError ? (
                  <FieldError>{[keyError, valuesError].filter(Boolean).join(" · ")}</FieldError>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.rows.length >= MAX_GIT_RULES}
          aria-label={`${label}: ${t("addRule")}`}
          onClick={() => props.onChange([...props.rows, ruleRow()])}
        >
          <Plus />
          {t("addRule")}
        </Button>
        {props.rows.length >= MAX_GIT_RULES ? (
          <span className="text-muted-foreground text-xs">{t("maxRules", { max: MAX_GIT_RULES })}</span>
        ) : null}
      </div>
      {listError ? <FieldError>{listError}</FieldError> : null}
    </div>
  );
}

/**
 * Where a space from GitHub comes from: the repository (owner/name), a folder
 * and the filters. `errors` are the API's field errors; `prefix` is "git."
 * when the settings are part of a new space.
 */
export function GitSettingsFields(props: {
  value: GitForm;
  onChange: (value: GitForm) => void;
  errors: Record<string, string>;
  prefix?: string;
}) {
  const t = useT(messages);
  const prefix = props.prefix ?? "";
  const { value } = props;
  const repositoryError = props.errors[`${prefix}repository`] ?? props.errors[prefix.replace(/\.$/, "")];
  const directoryError = props.errors[`${prefix}directory`];
  return (
    <>
      <Field data-invalid={Boolean(repositoryError)}>
        <FieldLabel htmlFor="git-repository">{t("repository")}</FieldLabel>
        <Input
          id="git-repository"
          value={value.repository}
          maxLength={200}
          required
          placeholder="example-org/handbook"
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={Boolean(repositoryError)}
          onChange={(event) => props.onChange({ ...value, repository: event.target.value })}
        />
        <FieldDescription>{t("repositoryHint")}</FieldDescription>
        {repositoryError ? <FieldError>{repositoryError}</FieldError> : null}
      </Field>
      <Field data-invalid={Boolean(directoryError)}>
        <FieldLabel htmlFor="git-directory">{t("directory")}</FieldLabel>
        <Input
          id="git-directory"
          value={value.directory}
          maxLength={400}
          placeholder="docs"
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={Boolean(directoryError)}
          onChange={(event) => props.onChange({ ...value, directory: event.target.value })}
        />
        <FieldDescription>{t("directoryHint")}</FieldDescription>
        {directoryError ? <FieldError>{directoryError}</FieldError> : null}
      </Field>
      <FieldSet>
        <FieldLegend variant="label">{t("filters")}</FieldLegend>
        <FieldDescription>{t("filtersHint")}</FieldDescription>
        <RuleList
          list="include"
          rows={value.include}
          onChange={(include) => props.onChange({ ...value, include })}
          errors={props.errors}
          prefix={prefix}
        />
        <RuleList
          list="exclude"
          rows={value.exclude}
          onChange={(exclude) => props.onChange({ ...value, exclude })}
          errors={props.errors}
          prefix={prefix}
        />
      </FieldSet>
    </>
  );
}
