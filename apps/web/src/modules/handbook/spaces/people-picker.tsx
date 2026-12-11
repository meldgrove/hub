import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { PeopleList } from "@hub/shared/api/users";
import { api } from "@/lib/api";
import { OptionPicker } from "@/ui/components/option-picker";
import { useDebounced } from "@/hooks/use-debounced";
import { defineMessages, useT } from "@/i18n";

const messages = defineMessages({
  en: {
    choose: "Choose a person",
    chooseSeveral: "Choose people",
    search: "Name or email",
    none: "No one found",
    remove: "Remove",
  },
  de: {
    choose: "Person wählen",
    chooseSeveral: "Personen wählen",
    search: "Name oder E-Mail",
    none: "Niemand gefunden",
    remove: "Entfernen",
  },
});

/** People with access to the Hub whose name or email contains `q` (the Hub's people list). */
function usePeople(q: string) {
  return useQuery({
    queryKey: ["handbook", "people", q],
    queryFn: ({ signal }) => api.get<PeopleList>("/people", { q: q || undefined }, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/**
 * Chooses people with access to the Hub, by id: one, or several with
 * `multiple`. `labels` names chosen people the current search does not list.
 */
export function PeoplePicker(props: {
  id?: string;
  value: string[];
  onChange: (value: string[]) => void;
  multiple?: boolean;
  labels?: Record<string, string>;
  /** People who cannot be chosen here (e.g. owners and editors already). */
  exclude?: string[];
  disabled?: boolean;
  invalid?: boolean;
}) {
  const t = useT(messages);
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 200);
  const people = usePeople(q);
  // Names of the people chosen here, for when a later search no longer lists them.
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const options = (people.data?.items ?? [])
    .filter((person) => !props.exclude?.includes(person.id))
    .slice(0, 50)
    .map((person) => ({ value: person.id, label: person.name, hint: person.email }));
  const labels = {
    ...props.labels,
    ...chosen,
    ...Object.fromEntries((people.data?.items ?? []).map((person) => [person.id, person.name])),
  };
  return (
    <OptionPicker
      id={props.id}
      options={options}
      value={props.value}
      onChange={(value) => {
        const names = options.filter((option) => value.includes(option.value));
        if (names.length > 0)
          setChosen((known) => ({
            ...known,
            ...Object.fromEntries(names.map((option) => [option.value, option.label])),
          }));
        props.onChange(value);
      }}
      multiple={props.multiple}
      labels={labels}
      placeholder={props.multiple ? t("chooseSeveral") : t("choose")}
      searchPlaceholder={t("search")}
      emptyText={t("none")}
      clearLabel={props.multiple ? t("remove") : undefined}
      onSearch={setQuery}
      disabled={props.disabled}
      invalid={props.invalid}
    />
  );
}
