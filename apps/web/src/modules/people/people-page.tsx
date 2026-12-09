import { useEffect, useState } from "react";
import { Mail, Search, UsersRound } from "lucide-react";
import type { Person } from "@hub/shared/api/users";
import { Page, PageHeader } from "@/ui/components/page";
import { EmptyState, ErrorState, LoadingState } from "@/ui/components/states";
import { Avatar, AvatarFallback, AvatarImage } from "@/ui/components/avatar";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Card, CardContent } from "@/ui/components/card";
import { Input } from "@/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@/ui/components/native-select";
import { useDebounced } from "@/hooks/use-debounced";
import { useT } from "@/i18n";
import { usePeople } from "./api";
import { messages } from "./messages";

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]!, words.at(-1)!] : words;
  return letters.map((word) => Array.from(word)[0]!.toUpperCase()).join("") || "?";
}

function PersonCard({ person }: { person: Person }) {
  const t = useT(messages);
  return (
    <Card className="py-4">
      <CardContent className="flex items-start gap-3 px-4">
        <Avatar className="size-10">
          {person.image ? <AvatarImage src={person.image} alt="" /> : null}
          <AvatarFallback>{initials(person.name)}</AvatarFallback>
        </Avatar>
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="truncate font-medium">{person.name}</p>
          <p className="text-muted-foreground truncate text-sm">{person.email}</p>
          {person.teams.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {person.teams.map((team) => (
                <Badge key={team.id} variant="secondary">
                  {team.name}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
        <Button asChild variant="ghost" size="icon" aria-label={t("email", { name: person.name })}>
          <a href={`mailto:${person.email}`}>
            <Mail />
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

export function PeoplePage(props: {
  q: string;
  team: string | undefined;
  onSearch: (search: { q?: string; team?: string }) => void;
}) {
  const t = useT(messages);
  const { onSearch } = props;
  const [text, setText] = useState(props.q);
  // A search from elsewhere (the frame's search) replaces the typed text.
  const [shown, setShown] = useState(props.q);
  if (props.q !== shown) {
    setShown(props.q);
    setText(props.q);
  }
  const q = useDebounced(text.trim(), 300);
  // Into the address once the typing settled, so the page can be shared and reloaded.
  const settled = q === text.trim();
  useEffect(() => {
    if (settled && q !== props.q) onSearch({ q: q || undefined, team: props.team });
  }, [settled, q, props.q, props.team, onSearch]);
  const people = usePeople(q, props.team);
  const teams = people.data?.teams ?? [];

  return (
    <Page>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:w-72">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            className="pl-8"
            aria-label={t("search")}
            placeholder={t("search")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        {teams.length > 0 ? (
          <NativeSelect
            aria-label={t("team")}
            value={props.team ?? ""}
            onChange={(event) => onSearch({ q: props.q || undefined, team: event.target.value || undefined })}
          >
            <NativeSelectOption value="">{t("allTeams")}</NativeSelectOption>
            {teams.map((team) => (
              <NativeSelectOption key={team.id} value={team.id}>
                {team.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ) : null}
        {people.data ? (
          <p className="text-muted-foreground text-sm sm:ml-auto" role="status">
            {t("count", { count: people.data.items.length })}
          </p>
        ) : null}
      </div>
      {people.isLoading ? (
        <LoadingState />
      ) : people.isError || !people.data ? (
        <ErrorState error={people.error} onRetry={() => void people.refetch()} />
      ) : people.data.items.length === 0 ? (
        <EmptyState
          icon={<UsersRound />}
          title={q ? t("emptySearch", { q }) : props.team ? t("emptyTeam") : t("empty")}
          description={q || props.team ? undefined : t("emptyHint")}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {people.data.items.map((person) => (
            <li key={person.id}>
              <PersonCard person={person} />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
