# Meldgrove Hub

A self-hosted start page for a small organisation. Each person sees their
day at a glance and everyone shares decisions, meeting notes and pages.

[Why five minutes in Hub can be enough](VISION.md)

- **Overview** shows today's Google meetings, who is coming and relevant
  decisions and Handbook pages. It lists Logbook steps, Handbook reviews,
  Notion tasks due and important emails, then deadlines and unanswered
  invitations for the next seven days. People connect their own accounts.
- **Morning brief** at the top of the overview: a short summary of the
  day, written by the AI model the installation chose (Mistral, Anthropic,
  OpenAI or any OpenAI-compatible API), at each person's time.
- **Logbook**: updates, decisions and learnings in one timeline with
  full-text search, and proposals decided in a consent process (feedback,
  Go or objection, then the decider publishes).
- **My tasks** gathers Logbook requests and Handbook reviews. Connecting
  Notion adds assigned tasks. No external task provider is required.
- **Meetings** keeps notes, transcripts and decisions in a shared log.
  After a meeting the overview asks participants to log it. The AI model
  can suggest decisions from the notes for a person to confirm.
  A recurring meeting links to the previous log.
- **Handbook**: the organisation's pages in spaces for everyone or for
  chosen teams, written in rich text or Markdown. Owners and editors change
  pages; readers and AI apps suggest changes for them to review and merge.
  Every version stays in the history. A space can also show a GitHub
  repository's Markdown files, read-only and in sync with every push.
- **People and teams** from Keycloak, OpenID Connect groups or explicit
  admin assignments. [Identity and access](docs/identity-and-access.md)
  covers first setup and upgrades.
- **Sign-in** through OpenID Connect for members, admins and superadmins. Signing out at
  the provider ends the Hub's session too (OpenID Connect back-channel
  logout).
- **[Search](docs/search.md)** by words or meaning. Filter by source,
  owning team, date and document type. Each result explains the match
  and flags decisions that have been replaced.
- **AI apps**: each person connects Claude, Le Chat or ChatGPT to the Hub
  (MCP, with sign-in) and can disconnect it at any time. Apps read what
  the person can read. Bots such as Crew search with service tokens
  that superadmins create. Superadmins see what apps and bots asked (AI activity).
- **Modules**: admins turn off what their organisation does not use
  (connected accounts, morning brief, Logbook, Meetings, Handbook). The data
  stays.
- English and German, per person, with their own time zone. Light and dark,
  works on phones.

Hono server, React web app and PostgreSQL in one Docker image, with error
reports and performance data for Sentry.

## Install on Linux

From a trusted release checkout on a new Docker server with systemd,
follow the [guided installation](docs/deployment.md#guided-installation).
It configures the app and verifies automatic Stable updates.

```sh
sudo ./meldgrove install hub
```

## Try it

Docker and Node.js 26 are needed.

```sh
docker compose -f compose.dev.yaml up -d   # PostgreSQL, Keycloak with test users
cp .env.example .env.local
npm ci
npm run dev
```

Open http://localhost:5173 and sign in as `erin@example.org` (member),
`fiona@example.org` (member in two teams) or `ada@example.org` (admin),
password `hub-dev`. `compose.dev.yaml` lists every test user.

## Documentation

- [Deployment](docs/deployment.md): a Linux server (Debian, Ubuntu), deploys
  from main, releases, backups, Sentry.
- [Configuration](docs/configuration.md): every environment variable.
- [Identity and access](docs/identity-and-access.md): roles, teams, Keycloak
  and other providers, back-channel logout.
- [Modules](docs/modules.md): what each module adds, turning modules off.
- [Context](docs/CONTEXT.md): the domain language.
- [Connected accounts](docs/connected-accounts.md): Google and Notion, what
  the Hub reads, how to set them up.
- [Morning brief](docs/morning-brief.md): what the AI model sees, how to
  set one up.
- [AI apps and bots](docs/agents.md): connecting Claude, Le Chat and
  ChatGPT, what they may do, how the sign-in works; the knowledge API for
  bots.
- [Logbook](docs/logbook.md): entry types, the consent process, roles and
  deadlines.
- [Upgrading from Projects](docs/retired-work.md) covers the removal of
  meeting actions and the local migration of independent work.
- [Meetings](docs/meetings.md): meeting logs, who is asked and who writes,
  what the AI model sees, the tools for AI apps.
- [Handbook](docs/handbook.md): spaces and pages, who reads and edits them,
  change sets, uploads, the tools for AI apps, spaces from GitHub.
- [IT knowledge base](docs/it-knowledge-base.md): moving it from the former
  webhook to a space from GitHub that bots find as `itkb`.
- [Architecture](docs/architecture.md): how it works inside.
- [Contributing](CONTRIBUTING.md): development setup, checks, releases.

## License

Licensed under the [GNU Affero General Public License, version 3 only](LICENSE)
(`AGPL-3.0-only`).
