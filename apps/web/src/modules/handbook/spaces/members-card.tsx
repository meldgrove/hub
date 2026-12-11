import { useId, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { toast } from "sonner";
import type { Space, SpaceMember } from "@hub/shared/api/handbook/spaces";
import type { SpaceRole } from "@hub/shared/handbook/roles";
import { ConfirmDialog } from "@/ui/components/confirm-dialog";
import { ErrorState, LoadingState } from "@/ui/components/states";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/components/card";
import { Field, FieldLabel } from "@/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/components/select";
import { Spinner } from "@/ui/components/spinner";
import { useMe } from "@/hooks/use-me";
import { hasRole } from "@hub/shared/roles";
import { api, errorMessage } from "../api";
import { membersQuery } from "../page/queries";
import { useT } from "@/i18n";
import { messages } from "./messages";
import { PeoplePicker } from "./people-picker";

/** Who reads the space: everyone or chosen teams. Admins change it in Administration → Handbook spaces. */
export function AccessCard({ space }: { space: Space }) {
  const t = useT(messages);
  const me = useMe();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("accessTitle")}</CardTitle>
        <CardDescription>
          {space.access === "everyone" ? t("accessEveryone") : t("accessTeams")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {space.access === "teams" ? (
          <ul className="flex flex-wrap gap-1.5">
            {space.teams.map((team) => (
              <li key={team.id}>
                <Badge variant="secondary">{team.name}</Badge>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-muted-foreground text-sm">
          {hasRole(me.role, "admin") ? (
            <Link to="/admin/handbook" className="underline underline-offset-4">
              {t("accessChange")}
            </Link>
          ) : (
            t("accessByAdmins")
          )}
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Owners and editors of a space, people with access to the Hub: owners
 * add and remove editors; only admins choose owners.
 */
export function MembersCard({ space }: { space: Space }) {
  const t = useT(messages);
  const queryClient = useQueryClient();
  const personId = useId();
  const roleId = useId();
  const members = useQuery(membersQuery(space.slug));
  const [person, setPerson] = useState<string[]>([]);
  const [role, setRole] = useState<SpaceRole>("editor");
  const [removing, setRemoving] = useState<SpaceMember | null>(null);
  const canOwners = space.abilities.manageOwners;
  const path = `/spaces/${encodeURIComponent(space.slug)}/members`;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["handbook", "space", space.slug] });
    await queryClient.invalidateQueries({ queryKey: ["handbook", "spaces"] });
  };

  const put = useMutation({
    /** `name`: a person listed already, whose role changes. */
    mutationFn: (input: { userId: string; role: SpaceRole; name?: string }) =>
      api.put<{ items: SpaceMember[] }>(`${path}/${input.userId}`, { role: input.role }),
    onSuccess: async (_result, input) => {
      await refresh();
      toast.success(input.name ? t("memberSaved", { name: input.name }) : t("memberAdded"));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const add = (event: FormEvent) => {
    event.preventDefault();
    const [userId] = person;
    if (!userId) return;
    put.mutate({ userId, role }, { onSuccess: () => setPerson([]) });
  };

  const remove = async (member: SpaceMember) => {
    try {
      await api.delete(`${path}/${member.userId}`);
      await refresh();
      toast.success(t("memberRemoved", { name: member.name || member.email }));
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  };

  const roleLabel = (value: SpaceRole) => (value === "owner" ? t("roleOwner") : t("roleEditor"));
  const memberIds = members.data?.items.map((member) => member.userId) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("members")}</CardTitle>
        <CardDescription>
          {space.abilities.readOnly
            ? canOwners
              ? t("membersHelpGitAdmin")
              : t("membersHelpGit")
            : canOwners
              ? t("membersHelpAdmin")
              : t("membersHelp")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {members.isPending ? (
          <LoadingState />
        ) : members.error ? (
          <ErrorState error={members.error} onRetry={() => void members.refetch()} />
        ) : members.data.items.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noMembers")}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {members.data.items.map((member) => {
              const locked = member.role === "owner" && !canOwners;
              const name = member.name || member.email;
              return (
                <li key={member.userId} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{name}</p>
                    <p className="text-muted-foreground truncate text-xs">{member.email}</p>
                  </div>
                  <Select
                    value={member.role}
                    disabled={locked || put.isPending}
                    onValueChange={(value) =>
                      put.mutate({ userId: member.userId, role: value as SpaceRole, name })
                    }
                  >
                    <SelectTrigger className="w-40" aria-label={t("roleOf", { name })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {canOwners || member.role === "owner" ? (
                        <SelectItem value="owner">{roleLabel("owner")}</SelectItem>
                      ) : null}
                      <SelectItem value="editor">{roleLabel("editor")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={locked}
                    aria-label={t("removeMember", { name })}
                    onClick={() => setRemoving(member)}
                  >
                    <X />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
          <Field>
            <FieldLabel htmlFor={personId}>{t("person")}</FieldLabel>
            <PeoplePicker id={personId} value={person} onChange={setPerson} exclude={memberIds} />
          </Field>
          <Field>
            <FieldLabel htmlFor={roleId}>{t("role")}</FieldLabel>
            <Select value={role} onValueChange={(value) => setRole(value as SpaceRole)}>
              <SelectTrigger id={roleId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="editor">{roleLabel("editor")}</SelectItem>
                {canOwners ? <SelectItem value="owner">{roleLabel("owner")}</SelectItem> : null}
              </SelectContent>
            </Select>
          </Field>
          <Button type="submit" disabled={put.isPending || person.length === 0}>
            {put.isPending ? <Spinner /> : null}
            {t("addMember")}
          </Button>
        </form>
      </CardContent>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("removeTitle", { name: removing?.name || removing?.email || "" })}
        description={t("removeText")}
        confirmLabel={t("remove")}
        destructive
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
    </Card>
  );
}
