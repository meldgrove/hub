import { useId, useState } from "react";
import type { User } from "@hub/shared/api/users";
import { ROLES, roleSchema, type Role } from "@hub/shared/roles";
import { Button } from "@meldgrove/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@meldgrove/ui/dialog";
import { Field, FieldError, FieldLabel } from "@meldgrove/ui/field";
import { Input } from "@meldgrove/ui/input";
import { NativeSelect, NativeSelectOption } from "@meldgrove/ui/native-select";
import { useMe } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useRoleLabel } from "@/lib/labels";
import { useAssignLocal } from "./api";
import { messages } from "./messages";

export function EditAccess({ user, subject }: { user: User; subject: string }) {
  const t = useT(messages);
  const label = useRoleLabel();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role | null>(null);
  const [teams, setTeams] = useState("");
  const assign = useAssignLocal();
  const me = useMe();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          assign.reset();
          setRole(user.role);
          setTeams(user.teams.map((team) => team.name).join(", "));
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="ms-2">
          {t("editLocal")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-all">{user.email}</DialogTitle>
          <DialogDescription>{t("localHint")}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          {t("localSubject")} <code className="break-all">{subject}</code>
        </p>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            assign.mutate(
              {
                id: user.id,
                subject,
                role,
                teams: role
                  ? teams
                      .split(",")
                      .map((part) => part.trim())
                      .filter(Boolean)
                  : [],
              },
              { onSuccess: () => setOpen(false) },
            );
          }}
        >
          <Field>
            <FieldLabel htmlFor={id}>{t("colRole")}</FieldLabel>
            <NativeSelect
              id={id}
              value={role ?? ""}
              onChange={(event) => setRole(roleSchema.safeParse(event.target.value).data ?? null)}
            >
              <NativeSelectOption value="">{label(null)}</NativeSelectOption>
              {ROLES.filter((option) => option !== "superadmin" || me.role === "superadmin").map((option) => (
                <NativeSelectOption key={option} value={option}>
                  {label(option)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "teams"}>{t("localTeams")}</FieldLabel>
            <Input
              id={id + "teams"}
              disabled={!role}
              value={role ? teams : ""}
              onChange={(event) => setTeams(event.target.value)}
            />
          </Field>
          {assign.isError ? <FieldError>{errorMessage(assign.error)}</FieldError> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={assign.isPending}>
              {t("saveAccess")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
