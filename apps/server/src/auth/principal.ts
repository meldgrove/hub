import type { Locale } from "@hub/shared/locale";
import type { Role } from "@hub/shared/roles";

/** The signed-in person of a request (someone with access: a role). */
export type UserPrincipal = {
  kind: "user";
  /** Session row ID for a browser request. Never the session token. */
  sessionId?: string;
  /** Epoch milliseconds of native IAM passkey verification, independent of Hub sign-in time. */
  authenticatedAt?: number;
  id: string;
  email: string;
  name: string;
  role: Role;
  image: string | null;
  locale: Locale;
  /** The person's own time zone; null until the first visit sets the browser's. */
  timeZone: string | null;
};

/** Who changes something. */
export type Actor = UserPrincipal;
