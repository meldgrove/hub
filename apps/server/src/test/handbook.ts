import { roleSchema } from "@hub/shared/roles";
import { getDb } from "../db/client";
import { newPageFile } from "@hub/shared/handbook/page";
import type { SpaceRole } from "@hub/shared/handbook/roles";
import type { AgentPrincipal } from "../agents/principal";
import type { UserPrincipal } from "../auth/principal";
import { oauthClients, oauthGrants, teams, users, userTeams } from "../db/schema";
import { issueCredential } from "../agents/credentials";
import { eq } from "drizzle-orm";
import { fetchAsApp } from "../modules/handbook/client";
import { createLivePage } from "../modules/handbook/pages/core";
import { spaceMembers, spaces, spaceTeams } from "../modules/handbook/schema";
import { createUser as createHubUser, request as hubRequest } from "./helpers";

/*
 * Test helpers of the Handbook (`modules/handbook`), ported from its own
 * app: people, spaces and pages, and requests as a person in the web app or
 * as their AI app.
 */

/** A person with access to the Hub (a member, or an admin). */
export async function createUser(options: { email?: string; name?: string; isAdmin?: boolean } = {}) {
  const email = options.email ?? `person-${Math.random().toString(36).slice(2, 8)}@example.org`;
  return createHubUser(options.isAdmin ? "admin" : "member", {
    email,
    name: options.name ?? email.split("@")[0]!,
  });
}

/** A team from the directory with these people in it. */
export async function createTeam(
  name: string,
  memberIds: string[] = [],
  options: { isActive?: boolean } = {},
) {
  const [team] = await getDb()
    .insert(teams)
    .values({ directoryId: `/${name.toLowerCase()}`, name, isActive: options.isActive ?? true })
    .returning();
  for (const userId of memberIds) await getDb().insert(userTeams).values({ userId, teamId: team!.id });
  return team!;
}

/** A space for everyone (or for `teams`) with optional members: `{ [userId]: "owner" | "editor" }`. */
export async function createSpace(
  options: {
    slug?: string;
    name?: string;
    members?: Record<string, SpaceRole>;
    teams?: string[];
    properties?: (typeof spaces.$inferInsert)["properties"];
    pageTypes?: (typeof spaces.$inferInsert)["pageTypes"];
  } = {},
) {
  const slug = options.slug ?? `space-${Math.random().toString(36).slice(2, 8)}`;
  const [space] = await getDb()
    .insert(spaces)
    .values({
      slug,
      name: options.name ?? slug,
      access: options.teams ? "teams" : "everyone",
      properties: options.properties ?? [],
      pageTypes: options.pageTypes ?? [],
    })
    .returning();
  for (const teamId of options.teams ?? []) {
    await getDb().insert(spaceTeams).values({ spaceId: space!.id, teamId });
  }
  for (const [userId, role] of Object.entries(options.members ?? {})) {
    await getDb().insert(spaceMembers).values({ spaceId: space!.id, userId, role });
  }
  return space!;
}

/** A live page through the page core, as if an editor created it. */
export async function createPage(
  space: typeof spaces.$inferSelect,
  options: {
    title: string;
    body?: string;
    parentPath?: string | null;
    slug?: string;
    markdown?: string;
    authorId?: string;
  },
) {
  return getDb().transaction((tx) =>
    createLivePage(tx, {
      space,
      parentPath: options.parentPath ?? null,
      slug: options.slug,
      markdown:
        options.markdown ??
        newPageFile(
          { title: options.title, body: options.body ?? "" },
          { properties: space.properties, pageTypes: space.pageTypes },
        ),
      author: { userId: options.authorId ?? null, via: "web", clientName: null },
    }),
  );
}

const AGENT = "agent:";

/** Stands for an AI app of the person (`request` with `token`), named `name`. */
export async function createToken(userId: string, name = "Test agent") {
  return `${AGENT}${userId}:${name}`;
}

/** The AI app a `createToken` value stands for, as the Hub's MCP server would hand it to the tools. */
export async function agentOf(token: string): Promise<AgentPrincipal> {
  const rest = token.slice(AGENT.length);
  const userId = rest.slice(0, rest.indexOf(":"));
  const [user] = await getDb().select().from(users).where(eq(users.id, userId));
  const principal: UserPrincipal = {
    kind: "user",
    id: user!.id,
    email: user!.email,
    name: user!.name,
    role: roleSchema.parse(user!.role),
    image: null,
    locale: "en",
    timeZone: null,
  };
  return {
    kind: "agent",
    user: principal,
    credentialId: "00000000-0000-4000-8000-000000000000",
    grantId: "00000000-0000-4000-8000-000000000000",
    clientName: rest.slice(rest.indexOf(":") + 1),
  };
}

/** Connects an AI app for the person (as the consent screen would): an access token for /mcp. */
export async function connectApp(userId: string, name = "Claude") {
  const [client] = await getDb()
    .insert(oauthClients)
    .values({
      clientId: `hub_client_${name}_${Math.random().toString(36).slice(2, 8)}`,
      registration: "dynamic",
      name,
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    })
    .returning();
  const [grant] = await getDb()
    .insert(oauthGrants)
    .values({ clientId: client!.id, userId, redirectUri: "https://claude.ai/api/mcp/auth_callback" })
    .returning();
  const access = await issueCredential(getDb(), {
    kind: "oauth_access",
    name,
    userId,
    grantId: grant!.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return access.secret;
}

/**
 * A request as a person in the web app (`userId`, through the whole app),
 * or as their AI app (`token` from `createToken`, through the module's
 * routes as its tools call them).
 */
export async function request(
  method: string,
  path: string,
  options: {
    userId?: string;
    token?: string;
    body?: unknown;
    form?: FormData;
    headers?: Record<string, string>;
  } = {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test responses are read loosely
): Promise<{ status: number; body: any; headers: Headers }> {
  if (!options.token?.startsWith(AGENT)) return hubRequest(method, path, options);
  const headers: Record<string, string> = { accept: "application/json", ...options.headers };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetchAsApp(
    await agentOf(options.token),
    new Request(new URL(path.replace(/^\/api\/v1/, ""), "http://handbook.internal"), {
      method,
      headers,
      body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    }),
  );
  const type = response.headers.get("content-type") ?? "";
  const text = await response.text();
  return {
    status: response.status,
    body: text && type.includes("json") ? JSON.parse(text) : text,
    headers: response.headers,
  };
}

/**
 * Merges a change set as a person or their app, with the version of its
 * pages they see now (the merge refuses changes nobody reviewed).
 */
export async function mergeChangeSet(number: number, as: { userId?: string; token?: string }) {
  const seen = await request("GET", `/api/v1/handbook/change-sets/${number}`, as);
  return request("POST", `/api/v1/handbook/change-sets/${number}/merge`, {
    ...as,
    body: { itemsVersion: seen.body.itemsVersion ?? "unknown" },
  });
}

export { resetDatabase, testApp } from "./helpers";
