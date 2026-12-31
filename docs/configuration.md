# Configuration

Every environment variable. Blank values count as unset.

## Required

| Variable             | Description                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | PostgreSQL connection, e.g. `postgres://hub:secret@db:5432/hub`.                                               |
| `APP_URL`            | The public address, e.g. `https://hub.example.org`.                                                            |
| `AUTH_SECRET`        | Signs sessions; at least 32 characters (`openssl rand -base64 32`).                                            |
| `ENCRYPTION_KEY`     | Encrypts stored tokens; 32 bytes, base64 (`openssl rand -base64 32`). [Changing it](#changing-encryption_key). |
| `OIDC_ISSUER`        | The exact HTTPS issuer URL, e.g. `https://auth.example.org/realms/acme`.                                       |
| `OIDC_CLIENT_ID`     | The client registered there.                                                                                   |
| `OIDC_CLIENT_SECRET` | Its secret.                                                                                                    |

The app refuses to start with the example values of `AUTH_SECRET` and
`ENCRYPTION_KEY` from `.env.example` unless `APP_URL` is on `localhost`
(and `NODE_ENV` is not `production`).

### Changing ENCRYPTION_KEY

`ENCRYPTION_KEY` takes several keys, separated by commas. The first one
encrypts, all of them decrypt.

1. Create a key: `openssl rand -base64 32`.
2. Set `ENCRYPTION_KEY=<new>,<old>` in `.env` and run `docker compose up -d`.
   `docker compose restart` would keep the old value.
3. Run `docker compose exec web node apps/server/dist/cli.mjs rotate-secrets`.
   It encrypts every stored credential again. Repeat it until it reports
   `Encrypted again: 0` and nothing else to do.
4. Set `ENCRYPTION_KEY=<new>` and run `docker compose up -d` again. Keep the old key for as long as you
   keep backups made with it.

The command names what no key can open: enter that secret again, or let the
person connect their account again. Until then, keep the old key.

A value in `sessions` belongs to one sign-in and cannot be entered again: it
goes away when that person signs out or the session ends.

Stored credentials name the format they were encrypted in
(`apps/server/src/core/envelope.ts`). When a release changes the algorithm,
its notes say so; the same command then moves the stored credentials to it.

## Sign-in, roles and teams

See [Identity and access](identity-and-access.md).

| Variable                 | Default                | Description                                                                                                       |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `DIRECTORY`              | `oidc`                 | Set `keycloak` for the Admin API, `oidc` for groups at sign-in or `local` for explicit Hub assignments.           |
| `IAM_BUNDLED`            | `0`                    | Set `1` for [bundled ZITADEL](identity-and-access.md#bundled-zitadel) with `DIRECTORY=local`.                     |
| `IAM_ZITADEL_TOKEN`      | unset                  | Dedicated 64-character lowercase hex secret shared with IAM for Hub status and roster checks.                     |
| `IAM_PILOT_TOKEN`        | unset                  | 32-byte hex secret for the [isolated pilot](identity-and-access.md#local-iam-revocation-pilot) only.              |
| `IAM_NATIVE`             | `0`                    | Set `1` for [IAM passkeys](identity-and-access.md#iam-passkeys) on a fresh Hub. Requires `DIRECTORY=oidc`.        |
| `GROUP_MEMBERS`          | `/hub`                 | Members (and members of its subgroups) may use the Hub.                                                           |
| `GROUP_ADMINS`           | `/hub-admins`          | Admins manage access, modules and content settings.                                                               |
| `GROUP_SUPERADMINS`      | `-`                    | Dedicated group for integrations, updates, directory sync, audit logs and superadmin assignments. Off by default. |
| `GROUP_TEAMS`            | `/teams`               | The parent group whose direct subgroups are the teams; members of deeper subgroups count. `-` turns teams off.    |
| `OIDC_GROUPS_CLAIM`      | `groups`               | `DIRECTORY=oidc`: the claim with the groups (full paths); a dotted name reads a nested claim.                     |
| `KEYCLOAK_CLIENT_ID`     | `OIDC_CLIENT_ID`       | `DIRECTORY=keycloak`: the client whose service account reads users and groups.                                    |
| `KEYCLOAK_CLIENT_SECRET` | `OIDC_CLIENT_SECRET`   | Its secret.                                                                                                       |
| `DIRECTORY_SYNC_MINUTES` | `15`                   | `DIRECTORY=keycloak`: how often everyone's roles and teams are synced (also at each sign-in).                     |
| `OIDC_PROVIDER_NAME`     | `single sign-on`       | Shown on the sign-in button ("Sign in with …").                                                                   |
| `OIDC_SCOPES`            | `openid email profile` | Scopes to request; add `groups` if the provider needs it for the groups claim.                                    |
| `OIDC_PKCE`              | `true`                 | Proof Key for Code Exchange; turn off only for providers that reject it.                                          |

## The app

| Variable                | Default                              | Description                                                                                    |
| ----------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `APP_NAME`              | `Hub`                                | Shown in the app.                                                                              |
| `APP_ROLE`              | `all`                                | `all`, `web`, `worker` or `migrate`; the image's command sets it.                              |
| `RUN_MIGRATIONS`        | `false`                              | Apply migrations at start (single-container setups).                                           |
| `TRUST_PROXY`           | `false`                              | Reverse proxies in front that append to `X-Forwarded-For`: `true` (one), a number, or `false`. |
| `PORT`, `HOST`          | `3000`, `0.0.0.0`                    | Where the web process listens.                                                                 |
| `DATABASE_POOL_SIZE`    | `10`                                 | Database connections per process. A request waits up to 10 seconds for a free connection.      |
| `LOG_LEVEL`             | `info`                               | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`.                                |
| `WORKER_HEARTBEAT_FILE` | `/tmp/worker-heartbeat` in the image | The worker touches it for health checks.                                                       |

People choose their language (English or German) and time zone in My
settings. On their first visit, the Hub takes both from their browser.

## Connected accounts

Each person connects their own Google and Notion accounts for the overview
([Connected accounts](connected-accounts.md) explains how to set them up).
Without these, the overview says that the part is not set up.
[CRM contact lookup](connected-accounts.md#crm-contact-lookup) is separate.
[Switching apps](app-switching.md) requires separate approval by the same superadmin in both installations.
Leave `CRM_ORIGIN` unset to run the Hub without CRM.

| Variable               | Description                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `EVENT_ORIGIN`         | Optional HTTPS origin of Meldgrove Event for the switcher.                                                                             |
| `IAM_ORIGIN`           | HTTPS origin of Meldgrove IAM for the switcher. Required for bundled sign-in.                                                          |
| `HELPDESK_ORIGIN`      | Optional HTTPS origin of Meldgrove Helpdesk for the switcher.                                                                          |
| `BACKUP_ORIGIN`        | Optional HTTPS origin of Meldgrove Backup for the switcher.                                                                            |
| `CRM_ORIGIN`           | Optional HTTPS origin of one CRM, e.g. `https://crm.example.org`. Requires an HTTPS `APP_URL`. Both URLs must contain only the origin. |
| `GOOGLE_CLIENT_ID`     | The OAuth client in Google Cloud through which people connect Google.                                                                  |
| `GOOGLE_CLIENT_SECRET` | Its secret.                                                                                                                            |
| `NOTION_CLIENT_ID`     | The OAuth client ID of the public Notion integration people connect Notion to.                                                         |
| `NOTION_CLIENT_SECRET` | Its secret.                                                                                                                            |

## Morning brief

The AI model for the morning brief is set up in the app (**Administration →
AI model**), not here: [Morning brief](morning-brief.md).

## Handbook

| Variable        | Default                    | Description                                                                                                      |
| --------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `FILES_DIR`     | `/data/files` in the image | Where the Handbook keeps uploaded images and attachments ([Handbook](handbook.md#images-and-files)); back it up. |
| `MAX_UPLOAD_MB` | `20`                       | The largest upload, in MB.                                                                                       |

Spaces from GitHub ([Handbook](handbook.md#spaces-from-github)) need a
GitHub App; without `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` they keep
their pages but no longer sync, and say why.

| Variable                 | Default                  | Description                                                                                                         |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_APP_ID`          |                          | The GitHub App's ID (or client ID). Set it together with the private key.                                           |
| `GITHUB_APP_PRIVATE_KEY` |                          | The GitHub App's private key (PEM). On one line, write its line breaks as `\n`.                                     |
| `GITHUB_WEBHOOK_SECRET`  |                          | The GitHub App's webhook secret, at least 32 characters. The webhook is off when unset; the daily check still runs. |
| `GITHUB_API_URL`         | `https://api.github.com` | GitHub's API; for GitHub Enterprise Server `https://<host>/api/v3`.                                                 |

The Hub no longer reads `ITKB_WEBHOOK_SECRET` and `ITKB_GROUPS`: the IT
knowledge base is a space from GitHub now
([IT knowledge base](it-knowledge-base.md)).

## Search by meaning

Search finds documents by their words without any of these. With them, it
also finds them by meaning ([Architecture](architecture.md#search)); the
database then needs pgvector, which the PostgreSQL of
`compose.postgres.yaml` has. `compose.semantic.yaml` runs an embedding
service next to the Hub and sets `EMBEDDINGS_URL`, `EMBEDDINGS_MODEL` and
`EMBEDDINGS_MIN_SCORE` (`0.5`, fitted to bge-m3: passages that answer a
query score about 0.6 and more, unrelated ones below 0.45)
([Deployment](deployment.md#search-by-meaning)).

| Variable               | Default | Description                                                                                                            |
| ---------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| `EMBEDDINGS_URL`       |         | An embedding service with an OpenAI-compatible API (`POST <url>/embeddings`), e.g. `http://embeddings/v1`.             |
| `EMBEDDINGS_MODEL`     |         | The model it runs, e.g. `BAAI/bge-m3` (multilingual). A new model builds a new index; search works by words meanwhile. |
| `EMBEDDINGS_API_KEY`   |         | Sent as a bearer token, when the service needs one.                                                                    |
| `EMBEDDINGS_MIN_SCORE` | `0`     | Passages less similar to a query (cosine, 0 to 1) are no results by meaning.                                           |

## AI apps

See [AI apps and bots](agents.md).

| Variable                          | Default | Description                                                                                                  |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `OAUTH_ACCESS_TOKEN_MINUTES`      | `60`    | Lifetime of a connected app's access token.                                                                  |
| `OAUTH_REFRESH_TOKEN_DAYS`        | `30`    | Lifetime of a connected app's refresh token; each use gives a new one.                                       |
| `OAUTH_ALLOW_PRIVATE_CLIENT_URLS` | `false` | Development and tests only: accept client metadata documents on `http` and private addresses (localhost).    |
| `ACTIVITY_LOG_DAYS`               | `90`    | Days the activity log keeps what AI apps and bots asked (Administration → AI activity); `0` records nothing. |

## Sentry

| Variable                    | Default         | Description                                                              |
| --------------------------- | --------------- | ------------------------------------------------------------------------ |
| `SENTRY_DSN`                |                 | Error reports, logs and performance data to Sentry; off when unset.      |
| `SENTRY_ENVIRONMENT`        | `NODE_ENV`      | E.g. `production`.                                                       |
| `SENTRY_RELEASE`            | `hub@<version>` | Images set the version (a release, or the commit for builds of main).    |
| `SENTRY_TRACES_SAMPLE_RATE` | `0`             | Share of requests and page loads traced (0 to 1); `0` turns tracing off. |

## Docker Compose

[Backups](deployment.md#backups) uses `BACKUP_URL` (the HTTPS address of
Meldgrove Backup), `BACKUP_TOKEN` (the token for this Hub source) and
optionally `BACKUP_DATABASE_URL` (a dedicated read-only PostgreSQL login).
Without a separate login the agent uses `DATABASE_URL`. Leave `BACKUP_URL`
blank to keep the agent idle.

| Variable            | Description                                                                |
| ------------------- | -------------------------------------------------------------------------- |
| `HUB_VERSION`       | A release like `0.1.0`, or `sha-<full commit>` for development.            |
| `HUB_PORT`          | Host port of `web` on `127.0.0.1` (default `3000`), for the reverse proxy. |
| `POSTGRES_PASSWORD` | With `compose.postgres.yaml`.                                              |

### Update service

Only the web process needs `UPDATER_URL` and `UPDATER_TOKEN`. An empty URL
outside Compose leaves version information available without a managed
installation. See [Automatic updates](deployment.md#automatic-updates)
for host setup, tokens and allowed versions.
