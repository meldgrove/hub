import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "../../db/schema/auth";

/**
 * The accounts each person connected for themselves (Google, Notion, CRM). Tokens
 * are encrypted with `encryptSecret`, never returned or logged, and only used
 * for this person.
 */
export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** google, notion or crm (`@hub/shared/api/connections`). */
    provider: text("provider").notNull(),
    /** The account at the provider: the Google subject, the Notion user ID or the CRM user ID. */
    accountId: text("account_id").notNull(),
    /** Shown to the person: the Google address, the Notion workspace or the CRM display name. */
    accountName: text("account_name").notNull(),
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),
    /** Null when the provider does not say (Notion). */
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    /** The permissions granted, separated by spaces. */
    scopes: text("scopes").notNull().default(""),
    /** active, or reconnect: the provider ended the access and the person connects again. */
    status: text("status").notNull().default("active"),
    /** Provider details, e.g. the Notion task databases found so far. */
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    /** Until then one process exchanges the refresh token (`refresh.ts`); the others wait. */
    refreshingUntil: timestamp("refreshing_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("idx_connections_user_provider").on(table.userId, table.provider)],
);

/**
 * A connection the person started and has not finished: the OAuth `state`,
 * which only this person can complete, for ten minutes, once.
 */
export const connectionRequests = pgTable(
  "connection_requests",
  {
    state: text("state").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    /** Encrypted PKCE verifier or pending CRM confirmation. Null for providers without PKCE. */
    codeVerifier: text("code_verifier"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_connection_requests_expires").on(table.expiresAt)],
);
