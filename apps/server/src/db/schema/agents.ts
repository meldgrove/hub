import { index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { teams } from "./app";
import { users } from "./auth";

/**
 * Credentials of AI apps and bots, stored as SHA-256 hashes: the access and
 * refresh tokens an app gets when its person connects it (OAuth), and the
 * service tokens admins create for bots (knowledge API).
 */
export const credentials = pgTable(
  "credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** oauth_access, oauth_refresh or service. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    prefix: text("prefix").notNull(),
    /** The person the token acts for; null for service tokens, which act for no one. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** The admin who created a service token. */
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    grantId: uuid("grant_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_credentials_user").on(table.userId),
    index("idx_credentials_grant").on(table.grantId),
  ],
);

/**
 * Teams an admin added to a service token: its bot reads what these teams
 * read too, besides what every member reads.
 */
export const credentialTeams = pgTable(
  "credential_teams",
  {
    credentialId: uuid("credential_id")
      .notNull()
      .references(() => credentials.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.credentialId, table.teamId] }),
    index("idx_credential_teams_team").on(table.teamId),
  ],
);

/** Apps that may ask people to connect them (OAuth clients): registered or by metadata document. */
export const oauthClients = pgTable("oauth_clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Generated for dynamic registration; the document URL for metadata documents. */
  clientId: text("client_id").notNull().unique(),
  /** dynamic or metadata_document. */
  registration: text("registration").notNull(),
  secretHash: text("secret_hash"),
  name: text("name").notNull(),
  clientUri: text("client_uri"),
  redirectUris: text("redirect_uris").array().notNull(),
  /** none, client_secret_post or client_secret_basic. */
  tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
  /** When the metadata document was last read. */
  fetchedAt: timestamp("fetched_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A person's consent for a connected app; disconnecting it ends all its tokens. */
export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    /** Consent to contact lookup for this grant only, bound to one CRM account and policy. */
    crmBinding: text("crm_binding"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_oauth_grants_user").on(table.userId)],
);

/** A pending sign-in of a connected app, from /oauth/authorize to the consent and code. */
export const oauthRequests = pgTable("oauth_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id")
    .notNull()
    .references(() => oauthClients.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  state: text("state"),
  codeChallenge: text("code_challenge").notNull(),
  scope: text("scope"),
  resource: text("resource"),
  /** The person who opened the consent screen first; only they may decide. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  /** SHA-256 of the authorization code, once approved. */
  codeHash: text("code_hash").unique(),
  grantId: uuid("grant_id"),
  codeUsedAt: timestamp("code_used_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What AI apps and bots asked (Administration → AI activity): who, through
 * which app, which tool, the search words or document, and how many results
 * (or that it failed). Never what the results said. Kept ACTIVITY_LOG_DAYS days.
 */
export const agentActivity = pgTable(
  "agent_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The person an AI app acted for; null for bots. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** The access or service token used (not a reference: tokens are removed after they expire). */
    credentialId: uuid("credential_id"),
    /** The person's name, or the bot's (service token's) name, at the time. */
    actor: text("actor").notNull(),
    /** app (a person's AI app, MCP) or bot (a service token, knowledge API). */
    channel: text("channel").notNull(),
    /** The AI app's name, e.g. "Claude"; null for bots. */
    client: text("client"),
    /** The MCP tool (search, fetch, find_people and the tools of modules, e.g. create_task) or search. */
    action: text("action").notNull(),
    /** The search words, the document ID or the name looked up (at most 500 characters). */
    query: text("query"),
    /** How many results; null when the request failed. */
    results: integer("results"),
    ms: integer("ms").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_agent_activity_created").on(table.createdAt)],
);
