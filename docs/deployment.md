# Deployment

For the person who runs the Hub on a Linux server, such as a VPS with Debian
or Ubuntu: requirements, [setup](#setup), [deploys from main](#deploys-from-main),
upgrades, backups and Sentry. Every environment variable is described in
[Configuration](configuration.md).

## Requirements

- **A server with Debian 12 or later** (or a similar system with systemd and
  apt, such as Ubuntu 24.04), with Docker Engine and its Compose plugin, and
  a domain name that points at it.
- **PostgreSQL 16 or later**: a database of its own, or the one
  `compose.postgres.yaml` adds. For [search by meaning](#search-by-meaning)
  with pgvector 0.8 or later.
- **Caddy** (or another reverse proxy on the server) that terminates HTTPS.
- **An OpenID Connect provider** for staff. Choose groups or local role
  assignments as described in [Identity and access](identity-and-access.md).

## What runs

Each [release](https://github.com/meldgrove/hub/releases) publishes the image
`ghcr.io/meldgrove/hub` for linux/amd64 and linux/arm64, tagged with its
version (`0.1.0`), its series (`0.1`; from 1.0.0 the major version, `1`) and
`latest`. A push to `main` that passes CI produces a development image
tagged `sha-<full commit>` (linux/amd64). The old `main` tag no longer
moves. Replace `HUB_VERSION=main` with the exact installed tag before
pulling again. Disable any external deployment hook that follows builds.

| File                    | Contains                                                                       |
| ----------------------- | ------------------------------------------------------------------------------ |
| `Dockerfile`            | The image. Its command (`all`, `web`, `worker`, `migrate`) picks the role.     |
| `compose.yaml`          | A one-off `migrate`, `web`, `worker`, the updater and the backup agent.        |
| `compose.postgres.yaml` | Adds PostgreSQL 18 with pgvector, for servers without a database of their own. |
| `compose.semantic.yaml` | Adds an embedding service, for [search by meaning](#search-by-meaning).        |

The image runs as an unprivileged user (uid 1000), which writes only to
`/data/files` (uploads) and `/tmp`; it cannot change the app's code. `web`
listens on port 3000, published on `127.0.0.1:3000` for a reverse proxy on
the same machine; `HUB_PORT` changes the host port.

### One container

Platforms that run a single image (no Compose) can use the command `all`
with `RUN_MIGRATIONS=true`: the web app and the worker then share one
process.

## Guided installation

For a fresh Linux installation, use a trusted release checkout that
contains `meldgrove`. Start in its root folder, writable only by trusted
operators. Install Docker Engine, Docker Compose 2.24 or newer, Git, curl
and Python 3.10+ on a server with systemd. Have a domain and the sign-in
provider's client registration page ready.

```sh
sudo ./meldgrove install hub
```

Choose the port and either bundled PostgreSQL or an empty external database.
The installer shows the redirect URI, asks for OpenID Connect details,
writes private settings to `.env` and starts the full stack. It enables
**Stable** updates and tests the private updater from the running app.
It reads the exact version from a release tag or asks for the version
matching the checkout. Use only a reviewed, digest-pinned build before
the first release. Keep automatic updates off for local source builds.

Finish HTTPS, [assign the first local superadmin](identity-and-access.md#local-assignments-directorylocal).
Back up `.env` privately. The following manual setup is an alternative.

For an existing installation, run these from the active Compose folder.
If the launcher is missing after an image update, copy `meldgrove` from
the trusted checkout of the matching release and make it executable.
The first command only checks. Use the second to restore a missing updater,
token or server watcher. Repair can restart the web service. Keep the
current version pinned and the updater volume intact to retain the selected
mode. Stop separate deployment automation first.

```sh
sudo ./meldgrove check hub
sudo ./meldgrove repair hub
```

The [shared installer](https://github.com/meldgrove/updater#guided-installation)
checks the downloaded files against pinned hashes. The host setup runs as
root. Platform deployments use their own deploy hook.

## Setup

The following steps cover manual setup.

On a server with Debian 12 or later, or a similar system such as Ubuntu,
run the commands as root (`sudo -i`).

1. **Docker:** install Docker Engine and the Compose plugin from Docker's
   apt repository ([Debian](https://docs.docker.com/engine/install/debian/),
   [Ubuntu](https://docs.docker.com/engine/install/ubuntu/)).
2. **Get the files:** copy `compose.yaml`, `compose.postgres.yaml` (without a
   database of its own) and `.env.example` into `/srv/hub`.
3. **Register the app at the provider** with the redirect URL
   `<APP_URL>/api/auth/callback/oidc` and the back-channel logout URL
   `<APP_URL>/api/auth/backchannel-logout`
   ([Identity and access](identity-and-access.md)).
4. **Create `.env`** from `.env.example` (`cp .env.example .env`,
   `chmod 600 .env`) and set production values: `HUB_VERSION` (the newest
   release, such as `0.1.0`), `APP_URL`, `DATABASE_URL`, new secrets
   (`openssl rand -base64 32` for `AUTH_SECRET` and `ENCRYPTION_KEY`), the
   `OIDC_*` values, `DIRECTORY` and any role groups. For local roles,
   [bootstrap the superadmin](identity-and-access.md#local-assignments-directorylocal)
   after startup. Remove `NODE_ENV=development` and
   `RUN_MIGRATIONS`. Without a database of its own, add
   `COMPOSE_FILE=compose.yaml:compose.postgres.yaml`, a `POSTGRES_PASSWORD`
   (`openssl rand -hex 32`) and
   `DATABASE_URL=postgres://hub:<POSTGRES_PASSWORD>@postgres:5432/hub`.
5. **Start:** `docker compose up -d --pull always`.
6. **HTTPS:** point the domain's DNS at the server, install Caddy
   (`apt install caddy`), and put this site into `/etc/caddy/Caddyfile`:

   ```text
   hub.example.org {
   	reverse_proxy 127.0.0.1:3000
   }
   ```

   Then `systemctl reload caddy`. Caddy gets the certificate itself. With
   `HUB_PORT` set, use that port instead of 3000.

7. Open `APP_URL` and sign in.
8. [Configure the updater](#automatic-updates) and verify that it can install updates.

## Deploys from main

GitHub Actions builds development images without deploying them. For a
one-time deployment, wait for the push to pass CI and the image build to
finish. In **Actions → Deploy → Run workflow**, select `main` and enter
its full 40-character commit SHA. A different branch or commit skips the
deployment. A newer push never starts another deployment.

The workflow checks CI and the published image, then checks the branch tip
again before connecting. With `DEPLOY_HOST` set in the GitHub environment
`production`, it connects to `deploy@<DEPLOY_HOST>` over SSH (secret `DEPLOY_SSH_KEY`,
variable `DEPLOY_KNOWN_HOSTS`). It sends one JSON request on standard input:

```json
{
  "image": "ghcr.io/meldgrove/hub:sha-<commit>",
  "token": "<token that may read the image, used once>",
  "settings": { "NAME": "value" }
}
```

`settings` are the app's settings from the environment `production` (the
list is in the workflow; secrets such as `OIDC_CLIENT_SECRET`,
`GOOGLE_CLIENT_SECRET` and `NOTION_CLIENT_SECRET` from its secrets, the
client IDs from its variables; the GitHub App of spaces from GitHub as
variable `HANDBOOK_GITHUB_APP_ID` and secrets `HANDBOOK_GITHUB_APP_PRIVATE_KEY`
and `HANDBOOK_GITHUB_WEBHOOK_SECRET`, since Actions refuses names that start
with `GITHUB_`). Store the private key on one line, its line breaks written as
`\n` (`awk 'NR>1{printf "\\n"}{printf "%s",$0}' key.pem`): deploy scripts that
write settings into a file may refuse line breaks. The server's deploy script pulls the image, writes the settings,
runs the migrations, starts `web` and `worker`, waits until both are healthy
and goes back to the image before when they are not. Server settings
(`APP_URL`, `DATABASE_URL`, `AUTH_SECRET`, `ENCRYPTION_KEY`, `TRUST_PROXY`)
stay on the server. Only the newest commit on `main` deploys.

The SSH command runs no command of its own: the server decides what the
key may do. Bind the key to the deploy script with a forced command in
`~deploy/.ssh/authorized_keys`, for example:

```text
restrict,command="sudo -n /usr/local/sbin/deploy-hub deploy" ssh-ed25519 AAAA… github-deploy-hub
```

with a sudoers rule that lets `deploy` run only that script. The Hub does not
ship the script; it must read the request above from standard input, check
that the image is `ghcr.io/meldgrove/hub:sha-<40 hex digits>`, log in to
`ghcr.io` with the token, and keep the image and settings before for a
rollback.

## Search by meaning

Search works by words without anything more. To also find documents by
meaning (a question in German finds an English entry), add
`compose.semantic.yaml`: Text Embeddings Inference with the multilingual
model `BAAI/bge-m3` makes the vectors (only on the containers' own
network), and the database keeps them with pgvector.

1. Add it in `.env`: `COMPOSE_FILE=compose.yaml:compose.semantic.yaml` (with
   your own PostgreSQL), or
   `COMPOSE_FILE=compose.yaml:compose.postgres.yaml:compose.semantic.yaml`.
2. Run `docker compose up -d --pull always`. The embedding service downloads
   the model (about 2 GB) at its first start; plan about 3 GB of memory for
   it.
3. The worker adds pgvector to the database (`semantic index created`),
   embeds every document (about three passages a second on four cores) and
   logs `semantic index updated`. Search finds by words meanwhile.

The vectors take about 5 KB per passage of up to 1,200 characters in the
database, half of it the search index (100,000 passages: about 0.5 GB).
Searches stay fast when the index fits in the database server's memory.

**Your own PostgreSQL** needs pgvector 0.8 or later installed (most managed
services offer it; on Debian the package `postgresql-18-pgvector`). The Hub
adds the extension itself when its database user may; otherwise an
administrator runs `create extension vector;` in the Hub's database once.
Until then the worker logs `semantic search unavailable` and search works
by words.

The embedding service can also run elsewhere: set the variables under
[Configuration](configuration.md#search-by-meaning) instead. With deploys
from main, set `EMBEDDINGS_URL` and `EMBEDDINGS_MODEL` as variables (a key
as a secret) of the environment `production`.

**From Qdrant** (installations before pgvector): use the new
`compose.postgres.yaml` (image `pgvector/pgvector:pg18`, the same
PostgreSQL 18 with pgvector; the data stays) and `compose.semantic.yaml`,
or install pgvector in your own database. Remove `QDRANT_URL` and
`QDRANT_API_KEY` from `.env`. The worker embeds every document again into
the database; the `qdrant` volume can then be deleted.

## Health checks

- `GET /-/livez`: the web process runs.
- `GET /-/readyz`: it reaches the database.
- The worker touches `/tmp/worker-heartbeat` every few seconds;
  `compose.yaml` checks its age.

## Upgrades

**Existing installations require review** on the first upgrade to pinned
OIDC identities. Follow [Review staff identities](identity-and-access.md#review-staff-identities)
with the new image before starting the web app and worker. Plan the same
review for changes of issuer, client ID or directory mode.

When upgrading from a version with Projects, first follow the
[Projects upgrade instructions](retired-work.md). The migration deletes
meeting actions and generated copies and retains independent work locally.

1. Read the release notes. Releases with **Upgrade steps needed** start a
   new series and list what to do.
2. Take the steps, copy the release's `compose.yaml` when it changed, change
   `HUB_VERSION` in `.env` and run `docker compose up -d --pull always`.

The `migrate` service applies database migrations before `web` and `worker`
start.

## Backups

Back up together:

- the PostgreSQL database (`pg_dump`, or the `postgres` volume), vectors
  included (`knowledge_passages`: the worker can make them again, which
  takes long for a large index),
- the `files` volume (`FILES_DIR`): the Handbook's uploaded images and
  attachments ([Handbook](handbook.md#images-and-files)),
- a separately secured copy of the configuration, including `AUTH_SECRET`,
  `ENCRYPTION_KEY`, `OIDC_CLIENT_SECRET` and any other integration secrets.
  The database and uploads do not contain these keys.

### Meldgrove Backup

1. On existing installations, update `compose.yaml` to a release with the
   `backup-agent` service. In Meldgrove Backup create one app source for
   this Hub. Keep the recovery kit separate from the server.
2. Save its `BACKUP_URL` and `BACKUP_TOKEN` in `.env`. Use HTTPS. Prefer
   `BACKUP_DATABASE_URL` with a dedicated login that can read all Hub tables
   and sequences, including schema migrations. The agent mounts the Handbook
   volume read-only at `/data/files` and opens no port.

   After upgrading from Projects, include the optional
   [private archive](retired-work.md#move-independent-work). A login with
   read access only to `public` and `drizzle` cannot back up this table.
   Run the following as its owner, replacing `hub_backup` with the dedicated
   backup login. The block does nothing on installations without an archive.

   ```sql
   DO $$
   BEGIN
     IF to_regclass('hub_retired_work.records') IS NOT NULL THEN
       GRANT USAGE ON SCHEMA hub_retired_work TO hub_backup;
       GRANT SELECT ON TABLE hub_retired_work.records TO hub_backup;
     END IF;
   END
   $$;
   ```

   Keep this access restricted to the backup login and trusted operators.
   Include all schemas in the dump. Compare the archive row count and
   ownership on an isolated restore before relying on that backup.

3. Run `docker compose up -d backup-agent` and
   `docker compose run --rm --no-deps backup-agent check`. Confirm that
   Backup reports Hub, its database and the `files` volume.
4. For a consistent restore point, pause imports and updates and stop
   writers with `docker compose stop web worker`. Keep PostgreSQL and the
   agent running. Start a backup in Backup. Check that it finishes without
   warnings, then restart the writers with `docker compose start web worker`.
   A live dump and file copy alone cannot guarantee a common point in time.

Follow the [restore guide](https://github.com/meldgrove/backup/blob/main/docs/restore.md)
in an isolated installation first. Restore both the database and `files`
with their permissions, recover the matching keys, then start only `web`
with outbound delivery blocked. Verify sign-in, a private page and an
attachment's checksum as its owner. Confirm that someone outside the team
cannot download it. Reconcile revoked access and pending jobs before
restoring external connections and starting the worker.

## Error reports and performance data (Sentry)

With `SENTRY_DSN` set, the server and the web app send error reports to
Sentry (or a compatible service). The release is `hub@<version>`, so reports
link to the code; images come with their source maps uploaded when the
repository has the Sentry secret ([Contributing](../CONTRIBUTING.md)).

- **Errors:** crashes, failed requests and errors the server logs, from the
  server and from browsers.
- **Performance:** set `SENTRY_TRACES_SAMPLE_RATE` (e.g. `0.2`) to trace
  that share of requests and page loads.
- **Logs:** warnings and errors of the server.
- **Cron monitors:** the worker reports the start and outcome of scheduled
  jobs. Two consecutive failures or missed check-ins open an issue. One
  successful run clears it.

Reports never contain names, email addresses, request data or variables;
error messages are left out because database errors can quote values. There
are no session replays.

### Worker check-ins during maintenance

If several jobs miss check-ins together, check whether the worker stopped.
Sentry keeps expecting runs during planned downtime. After restarting,
check for a successful run in the right Sentry environment. Even hourly
jobs start within the first minute.

- Every worker runs `hub-knowledge-index`, `hub-agents-prune`,
  `hub-handbook-git-sync`, `hub-handbook-prune`, `hub-logbook-readiness`,
  `hub-morning-briefs` and `hub-meetings-retention`. A disabled module
  still checks in and skips its work.
- Only `DIRECTORY=keycloak` runs `hub-directory-sync`. Native and bundled
  IAM run `hub-iam-status` every two minutes. The five-second roster poll
  has no cron monitor.

After a directory change, verify the new check-ins. Disable the old monitor
in Sentry only if no other installation uses it. Re-enable it before a
rollback.

## Logs

Every process logs JSON lines to standard output (`docker compose logs
worker`). Logs carry identifiers and error codes, never email addresses or
other personal data. Useful lines: `directory synced`, `access checked at
sign-in` (with the role), `sessions ended by the provider` and `logout token
rejected` (with the reason).

## Hardening

- Serve the app over HTTPS only. The Hub sends
  `Strict-Transport-Security: max-age=15552000`: a browser that opened the
  Hub over HTTPS uses only HTTPS for its host name for the next 180 days.
  The header covers that host name alone, not the names below it.
- Use the organisation's own identity provider, where people cannot choose
  their email address or groups themselves. Verify issuer and subject before
  assigning access. Email addresses never grant administration.
- Set up back-channel logout, so that ending someone's sessions at the
  provider also ends them in the Hub.

## Automatic updates

The [guided installation](#guided-installation) already configures the updater.
Use its check and repair commands to diagnose an existing Linux installation.

The web process connects to [Meldgrove Updater](https://github.com/meldgrove/updater)
at `UPDATER_URL`. Keep its port on the private Compose network. Set
`UPDATER_TOKEN` to an independent value from `openssl rand -hex 32`.
Compose passes the same value to the service as `API_TOKEN`. Without it,
other processes on that network can also talk to the service.

Only superadmins can check or install updates in the app. Existing admins
keep their role on upgrade. Set `GROUP_SUPERADMINS` or assign the role
[locally](identity-and-access.md#local-assignments-directorylocal).

A superadmin selects one mode for the installation in **Administration → Updates**.

- **Stable** (default) installs final releases in the current series
  after the configured delay (`UPDATE_COOLDOWN`, normally three days).
- **Unstable** installs the newest eligible release candidate or final
  release. Candidates may include experimental features.
- **main** follows the latest verified build of the current main commit
  for development. It may contain untested changes.
- **Manual only** keeps checking. Each installation needs a click in the app.

Unstable and main skip the delay and install at the next successful check,
normally within an hour. All automatic modes respect `UPDATE_WINDOW` and
`TZ`. Updates that need operator action wait for review. A one-time install
does not change the mode. Changing modes never installs an older version.

Compose defaults to [Meldgrove Updater 0.3.1](https://github.com/meldgrove/updater/releases/tag/v0.3.1).
On an existing Linux installation, check the backup and pin the running
image before leaving a moving tag. Update the Compose files and any
`UPDATER_VERSION` override. Unstable and main require a host that pins
the verified image digest. If the host lacks that support, refresh the
[host setup](https://github.com/meldgrove/updater#debian-and-similar-systems)
on active installations. A saved Preview setting becomes Stable. Disable
external hooks that track development tags.

CI publishes versioned development images for the updater. The separate
manual Deploy workflow above uses a commit tag for its own server. Do
not run both installation methods on the same server.
