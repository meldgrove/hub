import type { UserPrincipal } from "../auth/principal";

/** A connected AI app (Claude, Le Chat, ChatGPT) acting for its person with an access token. */
export type AgentPrincipal = {
  kind: "agent";
  /** The person, with the role they have now. Apps act as them, never with more rights. */
  user: UserPrincipal;
  /** The access token used, for last-use times and the activity log. */
  credentialId: string;
  /** The person's consent for the app. */
  grantId: string;
  /** Optional permission for this grant and a particular CRM connection. */
  crmBinding?: string | null;
  /** The app's registered name, e.g. "Claude". */
  clientName: string;
};

/** A bot (e.g. Crew) with a service token: it acts for no one and only reads the knowledge API. */
export type ServicePrincipal = {
  kind: "service";
  /** The service token used, for last-use times and the activity log. */
  credentialId: string;
  /** The token's name, e.g. "Crew". */
  name: string;
  /** The active teams an admin added to the token: the bot reads what they read too. */
  teams: string[];
};
