import { bigint, boolean, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * People who sign in, and people the directory sync knows. The
 * authentication library reads and writes this table and the ones below;
 * property names follow its field names.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Always lowercase. */
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** member, admin or superadmin (`@hub/shared/roles`); null: no access. */
    role: text("role"),
    /** Set by reviewed migrations. A disabled account cannot acquire a group role. */
    staffDisabled: boolean("staff_disabled").notNull().default(false),
    /** directory (Keycloak), sign_in (claims) or local (explicit admin assignment). */
    roleSource: text("role_source"),
    roleCheckedAt: timestamp("role_checked_at", { withTimezone: true }),
    /** Native IAM only. The reviewed privilege never comes from groups. */
    nativePrivilege: text("native_privilege"),
    /** Fingerprint of the approved revision, group claims and Hub mapping. */
    nativeRights: text("native_rights"),
    /** The person's ID at the identity provider (Keycloak user ID, OIDC subject). */
    directoryId: text("directory_id").unique(),
    /** Language of the interface: en or de (`@hub/shared/locale`). */
    locale: text("locale").notNull().default("en"),
    /** IANA time zone; null until the first visit sets the browser's. */
    timeZone: text("time_zone"),
    lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_users_role").on(table.role)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The provider's session ID (`sid` of the ID token), for back-channel logout. */
    oidcSid: text("oidc_sid"),
    nativeRights: text("native_rights"),
    nativeCheckedAt: timestamp("native_checked_at", { withTimezone: true }),
    /** Encrypted ID token of this browser, used only to sign it out at IAM. */
    nativeLogoutHint: text("native_logout_hint"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_sessions_user").on(table.userId), index("idx_sessions_oidc_sid").on(table.oidcSid)],
);

/** A retried IAM event cannot invalidate access granted after its first delivery. */
export const nativeLogouts = pgTable("native_logouts", {
  jti: text("jti").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_accounts_user").on(table.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_verifications_identifier").on(table.identifier)],
);

export const authRateLimits = pgTable("auth_rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});
