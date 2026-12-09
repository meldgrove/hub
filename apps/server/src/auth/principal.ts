import type { Locale } from "@hub/shared/locale";
import type { Role } from "@hub/shared/roles";

/** The signed-in person of a request (someone with access: a role). */
export type UserPrincipal = {
  kind: "user";
  id: string;
  email: string;
  name: string;
  role: Role;
  image: string | null;
  locale: Locale;
  /** The person's own time zone; null: DEFAULT_TIME_ZONE. */
  timeZone: string | null;
};

/** Who changes something. */
export type Actor = UserPrincipal;
