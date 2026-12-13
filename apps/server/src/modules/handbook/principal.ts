import { hasRole } from "@hub/shared/roles";
import type { Context } from "hono";
import type { Channel } from "@hub/shared/handbook/roles";
import type { UserPrincipal } from "../../auth/principal";
import type { AgentPrincipal } from "../../agents/principal";
import type { AppEnv } from "../../http/env";
import { forbidden } from "../../http/errors";
import { requireAdmin, requireUser } from "../../http/middleware";

/** A person in the Handbook: in the web app, or through an AI app acting for them. */
export type Principal = {
  kind: "user";
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  /** web (the web app) or mcp (an AI app). */
  channel: Channel;
  /** True for AI apps: they read what their person reads and write only into change sets. */
  agent: boolean;
  /** The AI app's name, e.g. "Claude". */
  clientName: string | null;
};

/**
 * The requests the module's MCP tools make to its own routes (`tools.ts`),
 * with the AI app they act for. Only code in this process can add one, so
 * no HTTP request can claim to be an AI app's.
 */
const APP_REQUESTS = new WeakMap<Request, AgentPrincipal>();

export function markAppRequest(request: Request, agent: AgentPrincipal) {
  APP_REQUESTS.set(request, agent);
}

export function webPrincipal(user: UserPrincipal): Principal {
  return {
    kind: "user",
    id: user.id,
    email: user.email,
    name: user.name,
    isAdmin: hasRole(user.role, "admin"),
    channel: "web",
    agent: false,
    clientName: null,
  };
}

export function appPrincipal(agent: AgentPrincipal): Principal {
  return {
    ...webPrincipal(agent.user),
    channel: "mcp",
    agent: true,
    clientName: agent.clientName || "AI app",
  };
}

/** Who makes the request: the signed-in person, or their AI app through the MCP tools. 401 otherwise. */
export function principalOf(c: Context<AppEnv>): Principal {
  const user = requireUser(c);
  const agent = APP_REQUESTS.get(c.req.raw);
  return agent ? appPrincipal(agent) : webPrincipal(user);
}

/** A short name for histories: "Ada Lovelace" or "Ada Lovelace via Claude". */
export function principalLabel(principal: Principal): string {
  const name = principal.name || principal.email;
  return principal.clientName ? `${name} via ${principal.clientName}` : name;
}

/** A person in the web app, not an AI app: edit locks and drafts. */
export function webPrincipalOf(c: Context<AppEnv>): Principal {
  const principal = principalOf(c);
  if (principal.agent) throw forbidden("Only possible in the web app");
  return principal;
}

/** An admin in the web app. AI apps never act as admins. */
export function adminPrincipalOf(c: Context<AppEnv>): Principal {
  requireAdmin(c);
  return webPrincipalOf(c);
}
