# Meldgrove Hub

A self-hosted start page for a small organisation. Each person sees their
day at a glance, and everyone shares one place for decisions, projects and
pages.

- **Overview**: the day ordered by time: today's meetings from Google, each
  meeting with others prepared (who is coming, open tasks between you,
  decisions and Handbook pages that belong to it), one list of what needs
  the person today (Logbook steps, Handbook reviews, tasks due in Projects
  and Notion, important emails), and what is coming up in the next 7 days
  (deadlines, meetings that need them, tasks others owe them). Each person connects their own accounts; the Hub only
  reads, and stores nothing it reads.
- **Morning brief** at the top of the overview: a short summary of the
  day, written by the AI model the installation chose (Mistral, Anthropic,
  OpenAI or any OpenAI-compatible API), at each person's time.
- **Logbook**: updates, decisions and learnings in one timeline with
  full-text search, and proposals decided in a consent process (feedback,
  Go or objection, then the decider publishes).
- **Projects**: projects with tasks, comments and the history of every
  change; My tasks gathers what waits for each person. AI apps read
  projects and change tasks for their person, and people undo any change.
- **Meetings**: one shared log of what came out of each meeting: notes,
  small decisions and tasks. After a meeting the overview asks its people;
  the AI model suggests decisions and tasks from the notes, a person
  confirms each, and tasks go to the owner's inbox in Projects. A meeting
  of a series shows last time's open tasks.
- **Handbook**: the organisation's pages in spaces for everyone or for
  chosen teams, written in rich text or Markdown. Owners and editors change
  pages; readers and AI apps suggest changes for them to review and merge.
  Every version stays in the history. A space can also show a GitHub
  repository's Markdown files, read-only and in sync with every push.
- **People and teams** from Keycloak groups (read through the Admin API) or
  from the groups claim of any OpenID Connect provider.
- **Roles from your sign-in**: member and admin, from groups. Signing out at
  the provider ends the Hub's session too (OpenID Connect back-channel
  logout).
- **Search** across the Hub by words, and by meaning with pgvector in its
  PostgreSQL and an embedding model of your choice.
- **AI apps**: each person connects Claude, Le Chat or ChatGPT to the Hub
  (MCP, with sign-in), so the AI can search and read it, and work on
  project tasks, for them; they can disconnect it at any time. Bots such as Crew search with service tokens
  that admins create. Admins see what apps and bots asked (AI activity).
- **Modules**: admins turn off what their organisation does not use
  (connected accounts, morning brief, Logbook, Projects, Meetings, Handbook); the data
  stays.
- English and German, per person, with their own time zone. Light and dark,
  works on phones.

Hono server, React web app and PostgreSQL in one Docker image, with error
reports and performance data for Sentry.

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
- [Projects](docs/projects.md): projects and tasks, who may change what,
  history and undo, the tools for AI apps.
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
