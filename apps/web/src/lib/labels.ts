import type { Role } from "@hub/shared/roles";
import { defineMessages, useT } from "@/i18n";

/** Words for the app's fixed values: roles. */
export const labelMessages = defineMessages({
  en: { member: "Member", admin: "Admin", superadmin: "Superadmin", noRole: "No access" },
  de: { member: "Mitglied", admin: "Admin", superadmin: "Superadmin", noRole: "Kein Zugriff" },
});

export function useRoleLabel() {
  const t = useT(labelMessages);
  return (role: Role | null) => (role ? t(role) : t("noRole"));
}
