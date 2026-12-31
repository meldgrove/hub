import { z } from "zod";
import { parseKeys } from "./core/envelope";

/**
 * Settings from the environment. Read them only through `config()`; blank
 * values count as unset. Document every variable in docs/configuration.md.
 * Everything else is configured in the app and stored in the database.
 */
const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());
const withDefault = <T extends z.ZodType>(schema: T, fallback: z.input<T>) =>
  z.preprocess(blankToUndefined, schema.default(fallback as never));
const flag = (fallback: boolean) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() !== ""
        ? ["1", "true", "yes", "on"].includes(value.trim().toLowerCase())
        : undefined,
    z.boolean().default(fallback),
  );
/** A group name or path; "-" turns it off. */
const group = (fallback: string) =>
  z.preprocess(
    blankToUndefined,
    z
      .string()
      .max(255)
      .default(fallback)
      .transform((value) => (value.trim() === "-" ? null : value.trim())),
  );

/**
 * The secrets of .env.example and older examples. They are public, so they
 * are for local development only: with them, anyone holding a database
 * backup could decrypt the stored tokens and keys, and anyone could sign
 * sessions. config.test.ts checks that .env.example's values are listed.
 */
export const EXAMPLE_SECRETS = {
  AUTH_SECRET: ["change-me-to-a-long-random-value", "development-secret-development-secret"],
  ENCRYPTION_KEY: ["ZGV2ZWxvcG1lbnQta2V5LWRldmVsb3BtZW50LWtleSE="],
} as const;

/** An APP_URL on this computer: local development, where the example secrets are fine. */
function isLocalAppUrl(appUrl: string): boolean {
  const host = new URL(appUrl).hostname;
  return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";
}

const appOrigin = optional(
  z
    .url()
    .refine((value) => {
      const url = URL.parse(value);
      return url?.protocol === "https:" && (value === url.origin || value === url.origin + "/");
    }, "Use an HTTPS origin without a path")
    .transform((value) => new URL(value).origin),
);

const schema = z
  .object({
    NODE_ENV: withDefault(z.enum(["development", "test", "production"]), "development"),
    /** Which part of the application this process runs. */
    APP_ROLE: withDefault(z.enum(["all", "web", "worker", "migrate"]), "all"),
    PORT: withDefault(z.coerce.number().int().min(1).max(65535), 3000),
    HOST: withDefault(z.string(), "0.0.0.0"),
    /** The public URL of the app, e.g. https://hub.example.org */
    APP_URL: withDefault(z.url(), "http://localhost:3000"),
    APP_NAME: withDefault(z.string().min(1).max(100), "Hub"),
    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_SIZE: withDefault(z.coerce.number().int().min(1).max(200), 10),
    /** Signs sessions. At least 32 characters. */
    AUTH_SECRET: z.string().min(32),
    /** Encrypts stored tokens (connected accounts, AI provider keys). 32 bytes, base64. */
    /** One key, or several separated by commas: the first encrypts, all decrypt (docs/configuration.md). */
    ENCRYPTION_KEY: z.string().min(1),
    LOG_LEVEL: withDefault(z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]), "info"),
    /**
     * Reverse proxies in front of the app that append to X-Forwarded-For:
     * `true` (one), a number of hops, or `false`/0 (use the socket address).
     */
    TRUST_PROXY: z.preprocess((value) => {
      if (typeof value !== "string" || value.trim() === "") return undefined;
      const text = value.trim().toLowerCase();
      if (["true", "yes", "on"].includes(text)) return 1;
      if (["false", "no", "off"].includes(text)) return 0;
      return text;
    }, z.coerce.number().int().min(0).max(10).default(0)),
    /** Apply database migrations when the process starts (single-container setups). */
    RUN_MIGRATIONS: flag(false),
    /** Directory with the built web app. */
    WEB_DIST_DIR: optional(z.string()),
    MIGRATIONS_DIR: optional(z.string()),
    /** Where the Handbook keeps uploaded files. Keep it on a volume and in backups. */
    FILES_DIR: withDefault(z.string(), ".data/files"),
    /** Largest file upload, in megabytes. */
    MAX_UPLOAD_MB: withDefault(z.coerce.number().int().min(1).max(500), 20),
    /** Sign-in with an OpenID Connect provider (Keycloak, Microsoft Entra ID, Authentik, …). */
    OIDC_ISSUER: z.url(),
    OIDC_CLIENT_ID: z.string().min(1),
    OIDC_CLIENT_SECRET: z.string().min(1),
    IAM_BUNDLED: withDefault(z.enum(["0", "1"]), "0").transform((value) => value === "1"),
    IAM_ZITADEL_TOKEN: optional(z.string().regex(/^[a-f0-9]{64}$/)),
    IAM_PILOT_TOKEN: optional(z.string().regex(/^[a-f0-9]{64}$/)),
    /** A fresh installation using only the IAM passkey issuer. Fail closed on typos. */
    IAM_NATIVE: withDefault(z.enum(["0", "1"]), "0").transform((value) => value === "1"),
    OIDC_PROVIDER_NAME: withDefault(z.string().max(40), "single sign-on"),
    OIDC_SCOPES: withDefault(z.string(), "openid email profile"),
    /** Proof Key for Code Exchange; turn off only for providers that reject it. */
    OIDC_PKCE: flag(true),
    /**
     * Where roles and teams come from:
     * - keycloak: the Keycloak Admin API, synced every DIRECTORY_SYNC_MINUTES
     *   and at each sign-in; everyone in the groups is known before they sign in.
     * - oidc: the groups claim of the sign-in (any OpenID Connect provider);
     *   people appear after their first sign-in.
     * - local: OIDC for identity, separate admin assignments in Hub.
     */
    DIRECTORY: withDefault(z.enum(["keycloak", "oidc", "local"]), "oidc"),
    /** The claim with a person's groups (DIRECTORY=oidc). */
    OIDC_GROUPS_CLAIM: withDefault(z.string().min(1).max(100), "groups"),
    /** Groups (paths in Keycloak) that give each role; members of subgroups count. */
    GROUP_MEMBERS: group("/hub"),
    GROUP_ADMINS: group("/hub-admins"),
    /** Never promote anyone on upgrade. The operator must choose the group. */
    GROUP_SUPERADMINS: group("-"),
    /** The parent group whose direct subgroups are the teams; "-": no teams. */
    GROUP_TEAMS: group("/teams"),
    /** Client with a service account that may view users (DIRECTORY=keycloak); defaults to the sign-in client. */
    KEYCLOAK_CLIENT_ID: optional(z.string().min(1)),
    KEYCLOAK_CLIENT_SECRET: optional(z.string().min(1)),
    DIRECTORY_SYNC_MINUTES: withDefault(z.coerce.number().int().min(1).max(1440), 15),
    /** OAuth client through which each person connects their own Google account; off when unset. */
    GOOGLE_CLIENT_ID: optional(z.string().min(1).max(255)),
    GOOGLE_CLIENT_SECRET: optional(z.string().min(1).max(255)),
    /** The only permitted target for contact lookup. Never supplied by a user or an AI app. */
    CRM_ORIGIN: appOrigin,
    /** Navigation only. An origin alone does not connect an app. */
    EVENT_ORIGIN: appOrigin,
    IAM_ORIGIN: appOrigin,
    HELPDESK_ORIGIN: appOrigin,
    BACKUP_ORIGIN: appOrigin,
    /** Public Notion integration through which each person connects their own Notion; off when unset. */
    NOTION_CLIENT_ID: optional(z.string().min(1).max(255)),
    NOTION_CLIENT_SECRET: optional(z.string().min(1).max(255)),
    /**
     * Spaces from GitHub (`docs/handbook.md`): the GitHub App with read-only
     * access to the repositories' contents. Its ID (or client ID), its
     * private key (PEM, PKCS#1 or PKCS#8; `\n` for line breaks is fine) and
     * the secret its webhook deliveries are signed with. Off when unset.
     */
    GITHUB_APP_ID: optional(z.string().regex(/^[A-Za-z0-9.]{1,100}$/, "The GitHub App's ID or client ID")),
    GITHUB_APP_PRIVATE_KEY: optional(z.string().min(1).max(20_000)),
    GITHUB_WEBHOOK_SECRET: optional(z.string().min(32).max(500)),
    /** GitHub's API; another one for GitHub Enterprise Server (https://github.example.org/api/v3). */
    GITHUB_API_URL: withDefault(z.url(), "https://api.github.com"),
    /** The worker touches this file every few seconds, for container health checks. */
    WORKER_HEARTBEAT_FILE: optional(z.string()),
    /** Version of a release image, set by the image workflow; unset in images built from source. */
    APP_VERSION: optional(z.string().max(100)),
    UPDATER_URL: optional(z.url({ protocol: /^https?$/ })),
    UPDATER_TOKEN: optional(z.string().max(500)),
    /**
     * Search by meaning: an embedding service with an OpenAI-compatible API
     * (`POST /embeddings`, e.g. Text Embeddings Inference) makes the vectors
     * of the indexed documents; PostgreSQL keeps them with pgvector. On when
     * EMBEDDINGS_URL is set; keyword search works without.
     */
    /** Base URL of the embedding service, e.g. http://embeddings/v1 */
    EMBEDDINGS_URL: optional(z.url()),
    /** The model name the embedding service expects, e.g. BAAI/bge-m3. A new model builds a new index. */
    EMBEDDINGS_MODEL: optional(z.string().min(1).max(200)),
    EMBEDDINGS_API_KEY: optional(z.string().min(1)),
    /** Passages less similar to a query than this (cosine, 0 to 1) are no results by meaning. */
    EMBEDDINGS_MIN_SCORE: withDefault(z.coerce.number().min(0).max(1), 0),
    /** Lifetime of access tokens of connected AI apps (OAuth, MCP), in minutes. */
    OAUTH_ACCESS_TOKEN_MINUTES: withDefault(z.coerce.number().int().min(5).max(1440), 60),
    /** Lifetime of refresh tokens of connected AI apps, in days; each use gives a new one. */
    OAUTH_REFRESH_TOKEN_DAYS: withDefault(z.coerce.number().int().min(1).max(365), 30),
    /**
     * Development and tests only: let connected apps register with client
     * metadata documents on private addresses (e.g. localhost).
     */
    OAUTH_ALLOW_PRIVATE_CLIENT_URLS: flag(false),
    /**
     * Days the Hub keeps the activity log: what AI apps and bots asked
     * (Administration → AI activity). 0 records nothing.
     */
    ACTIVITY_LOG_DAYS: withDefault(z.coerce.number().int().min(0).max(3650), 90),
    /** Error reports and performance data to Sentry or a compatible service; off when unset. */
    SENTRY_DSN: optional(z.url()),
    SENTRY_ENVIRONMENT: optional(z.string().max(64)),
    SENTRY_RELEASE: optional(z.string().max(200)),
    /** Share of requests and page loads traced for performance data, 0 to 1. */
    SENTRY_TRACES_SAMPLE_RATE: withDefault(z.coerce.number().min(0).max(1), 0),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === "production" || !isLocalAppUrl(value.APP_URL)) {
      for (const name of ["AUTH_SECRET", "ENCRYPTION_KEY"] as const) {
        const values = name === "ENCRYPTION_KEY" ? value[name].split(",") : [value[name]];
        if (values.some((item) => (EXAMPLE_SECRETS[name] as readonly string[]).includes(item.trim()))) {
          ctx.addIssue({
            code: "custom",
            path: [name],
            message: "Replace the example value (openssl rand -base64 32)",
          });
        }
      }
    }
    if (
      value.CRM_ORIGIN &&
      value.NODE_ENV !== "test" &&
      (new URL(value.APP_URL).protocol !== "https:" ||
        value.APP_URL.replace(/\/$/, "") !== new URL(value.APP_URL).origin)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["APP_URL"],
        message: "Connecting CRM needs an HTTPS Hub origin without a path",
      });
    }
    try {
      parseKeys(value.ENCRYPTION_KEY);
    } catch {
      ctx.addIssue({ code: "custom", path: ["ENCRYPTION_KEY"], message: "Must be 32 bytes, base64-encoded" });
    }
    const issuer = URL.parse(value.OIDC_ISSUER);
    if (
      value.IAM_BUNDLED !== Boolean(value.IAM_ZITADEL_TOKEN) ||
      value.IAM_ZITADEL_TOKEN === value.OIDC_CLIENT_SECRET
    )
      ctx.addIssue({
        code: "custom",
        path: ["IAM_ZITADEL_TOKEN"],
        message: "Use a dedicated token only with IAM_BUNDLED=1",
      });
    if (value.IAM_BUNDLED) {
      if (value.DIRECTORY !== "local" || value.IAM_NATIVE || value.IAM_PILOT_TOKEN || !value.OIDC_PKCE)
        ctx.addIssue({
          code: "custom",
          path: ["IAM_BUNDLED"],
          message: "Bundled IAM needs DIRECTORY=local, PKCE and no native or pilot settings",
        });
      const origins = new Set<string>();
      for (const name of ["APP_URL", "OIDC_ISSUER", "IAM_ORIGIN"] as const) {
        const url = value[name] && URL.parse(value[name]);
        // Check the original spelling too. Navigation accepts a trailing slash and normalizes it.
        if (
          !url ||
          url.origin !== process.env[name] ||
          url.protocol !== "https:" ||
          url.port ||
          !z.hostname().safeParse(url.hostname).success ||
          !url.hostname.includes(".") ||
          url.hostname.endsWith(".") ||
          url.hostname.endsWith(".localhost") ||
          z.ipv4().safeParse(url.hostname).success ||
          origins.has(url.origin)
        )
          ctx.addIssue({ code: "custom", path: [name], message: "Use a distinct bare HTTPS host name" });
        if (url) origins.add(url.origin);
      }
    }
    if (value.IAM_PILOT_TOKEN) {
      const port = issuer?.port ? ":" + issuer.port : "";
      if (
        value.DIRECTORY !== "local" ||
        value.IAM_NATIVE ||
        !value.OIDC_PKCE ||
        value.IAM_PILOT_TOKEN === value.OIDC_CLIENT_SECRET ||
        value.OIDC_ISSUER !== "https://login.localhost" + port ||
        value.APP_URL !== "https://hub.localhost" + port ||
        value.IAM_ORIGIN !== "https://iam.localhost" + port
      )
        ctx.addIssue({
          code: "custom",
          path: ["IAM_PILOT_TOKEN"],
          message: "Only for the isolated local IAM and Hub pilot",
        });
    }
    if (value.IAM_NATIVE) {
      if (value.OIDC_ISSUER !== issuer?.origin)
        ctx.addIssue({ code: "custom", path: ["OIDC_ISSUER"], message: "Use the bare IAM login origin" });
      const app = URL.parse(value.APP_URL);
      if (
        !app ||
        app.origin !== value.APP_URL.replace(/\/$/, "") ||
        (app.protocol !== "https:" &&
          !(app.protocol === "http:" && isLocalAppUrl(value.APP_URL) && value.NODE_ENV !== "production"))
      )
        ctx.addIssue({ code: "custom", path: ["APP_URL"], message: "Use the HTTPS Hub origin" });
      if (
        value.DIRECTORY !== "oidc" ||
        value.OIDC_GROUPS_CLAIM !== "groups" ||
        !value.OIDC_PKCE ||
        value.KEYCLOAK_CLIENT_ID ||
        value.KEYCLOAK_CLIENT_SECRET
      )
        ctx.addIssue({
          code: "custom",
          path: ["IAM_NATIVE"],
          message: "IAM needs DIRECTORY=oidc, groups, PKCE and no Keycloak service account",
        });
      if (!value.GROUP_MEMBERS?.replaceAll("/", "").trim())
        ctx.addIssue({
          code: "custom",
          path: ["GROUP_MEMBERS"],
          message: "Choose an IAM group for Hub members",
        });
    }
    if (
      !issuer ||
      (issuer.protocol !== "https:" &&
        !(
          issuer.protocol === "http:" &&
          isLocalAppUrl(value.OIDC_ISSUER) &&
          value.NODE_ENV !== "production"
        )) ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["OIDC_ISSUER"],
        message: "Use an HTTPS issuer without credentials, query or fragment",
      });
    }
    if (value.DIRECTORY === "keycloak" && !/\/realms\/[^/]+\/?$/.test(value.OIDC_ISSUER)) {
      ctx.addIssue({
        code: "custom",
        path: ["OIDC_ISSUER"],
        message: "DIRECTORY=keycloak needs a Keycloak realm URL (…/realms/<realm>)",
      });
    }
    if (
      value.DIRECTORY !== "local" &&
      !value.GROUP_MEMBERS &&
      !value.GROUP_ADMINS &&
      !value.GROUP_SUPERADMINS
    ) {
      ctx.addIssue({ code: "custom", path: ["GROUP_MEMBERS"], message: "Set at least one group" });
    }
    for (const provider of ["GOOGLE", "NOTION"] as const) {
      const id = value[`${provider}_CLIENT_ID`];
      const secret = value[`${provider}_CLIENT_SECRET`];
      if (Boolean(id) !== Boolean(secret)) {
        ctx.addIssue({
          code: "custom",
          path: [id ? `${provider}_CLIENT_SECRET` : `${provider}_CLIENT_ID`],
          message: `Set both ${provider}_CLIENT_ID and ${provider}_CLIENT_SECRET, or neither`,
        });
      }
    }
    if (Boolean(value.GITHUB_APP_ID) !== Boolean(value.GITHUB_APP_PRIVATE_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: [value.GITHUB_APP_ID ? "GITHUB_APP_PRIVATE_KEY" : "GITHUB_APP_ID"],
        message: "Set both GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY, or neither",
      });
    }
    if (value.EMBEDDINGS_URL && !value.EMBEDDINGS_MODEL) {
      ctx.addIssue({
        code: "custom",
        path: ["EMBEDDINGS_MODEL"],
        message: "Set the model the embedding service runs",
      });
    }
    if (value.OAUTH_ALLOW_PRIVATE_CLIENT_URLS && value.NODE_ENV === "production") {
      ctx.addIssue({
        code: "custom",
        path: ["OAUTH_ALLOW_PRIVATE_CLIENT_URLS"],
        message: "Only for development and tests",
      });
    }
  });

/** The web address of a GitHub API: github.com for api.github.com, the server for Enterprise Server's /api/v3. */
export function githubWebUrl(apiUrl: string): string {
  const url = new URL(apiUrl);
  if (url.hostname === "api.github.com") return "https://github.com";
  return `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/api\/v3$/, "")}`;
}

/** Search by meaning (EMBEDDINGS_*). */
export type SemanticConfig = {
  embeddingsUrl: string;
  model: string;
  embeddingsApiKey: string | null;
  minScore: number;
};

/** The GitHub App of spaces from GitHub (GITHUB_*). */
export type GitHubConfig = {
  appId: string;
  /** PEM text with real line breaks. */
  privateKey: string;
  apiUrl: string;
  /** Where people open the repositories: https://github.com, or the Enterprise Server's address. */
  webUrl: string;
};

export type Config = z.infer<typeof schema> & {
  /** Native IAM and bundled ZITADEL both check browser and personal access through IAM. */
  iamSessions: boolean;
  /** Null when the GitHub App is not set up. */
  github: GitHubConfig | null;
  /** Null when search by meaning is off. */
  semantic: SemanticConfig | null;
};

let cached: Config | undefined;

/** A missing or invalid variable. Its message names variables and rules, never values. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

export function config(): Config {
  if (cached) return cached;
  const parsed = schema.safeParse({
    ...process.env,
    BACKUP_ORIGIN: process.env.BACKUP_ORIGIN ?? process.env.BACKUPS_ORIGIN,
  });
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new ConfigError(`Invalid configuration:\n${problems}`);
  }
  const value = parsed.data;
  cached = {
    ...value,
    iamSessions: value.IAM_NATIVE || value.IAM_BUNDLED,
    ...(value.IAM_BUNDLED && { OIDC_SCOPES: "openid email profile" }),
    ...(value.IAM_NATIVE && {
      OIDC_SCOPES: "openid profile email groups",
      GROUP_ADMINS: null,
      GROUP_SUPERADMINS: null,
    }),
    APP_URL: value.APP_URL.replace(/\/+$/, ""),
    github:
      value.GITHUB_APP_ID && value.GITHUB_APP_PRIVATE_KEY
        ? {
            appId: value.GITHUB_APP_ID,
            privateKey: value.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n").trim(),
            apiUrl: value.GITHUB_API_URL.replace(/\/+$/, ""),
            webUrl: githubWebUrl(value.GITHUB_API_URL),
          }
        : null,
    semantic:
      value.EMBEDDINGS_URL && value.EMBEDDINGS_MODEL
        ? {
            embeddingsUrl: value.EMBEDDINGS_URL.replace(/\/+$/, ""),
            model: value.EMBEDDINGS_MODEL,
            embeddingsApiKey: value.EMBEDDINGS_API_KEY ?? null,
            minScore: value.EMBEDDINGS_MIN_SCORE,
          }
        : null,
  };
  return cached;
}

/** Tests only: forget the cached configuration after changing process.env. */
export function resetConfigForTests() {
  cached = undefined;
}
