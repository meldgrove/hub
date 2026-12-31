# AGENTS.md

Meldgrove Hub is a self-hosted start page for small organisations: each
person's day at a glance (meetings, important emails, open tasks, important
decisions, a morning brief), people and teams from the identity provider,
the Logbook (updates, decisions, learnings and the consent process;
`docs/logbook.md`), Meetings (a shared log of what came out of each
meeting; `docs/meetings.md`) and the Handbook (spaces of pages; `docs/handbook.md`). It is a modular monolith: admins can turn modules off
(`docs/modules.md`). User documentation is in `docs/`; contributor setup is
in `CONTRIBUTING.md`; how it works inside is in `docs/architecture.md`; the
domain language is in `docs/CONTEXT.md` (use its words).

## Stack

npm workspaces, Node.js 26, strict TypeScript 7, Oxlint (`.oxlintrc.json`)
and Prettier.

- `apps/server`: Hono (API under `/api/v1`), Better Auth (OIDC sign-in under
  `/api/auth`), jose (back-channel logout tokens), Drizzle ORM on PostgreSQL,
  pino logs, Sentry, Vitest.
- `apps/web`: Vite + React 19, TanStack Router and Query, Tailwind CSS 4,
  shared components from `@meldgrove/ui`, react-hook-form with zod. English and German.
- `packages/shared` (`@hub/shared/*`): zod schemas of the API
  (`api/*.ts`), roles, languages and time zones, error report redaction.

One Docker image runs every process: `APP_ROLE` = `all | web | worker | migrate`.

## Layout

```
apps/server/src/
  main.ts          entry; APP_ROLE selects the processes
  cli.ts           commands for operators (`node dist/cli.mjs <module> <command>`); modules offer them
  instrument.ts    starts Sentry before the app loads (node --import)
  config.ts        every environment variable (zod); read only via config()
  db/schema/       the core tables (auth.ts, app.ts, knowledge.ts, agents.ts); db/client.ts, db/migrate.ts
  auth/            Better Auth, session → principal, back-channel logout
  directory/       OIDC identities, group sources, local assignments and reviewed migrations
  ai/              the installation's AI model: provider clients, generateJson, settings (key encrypted)
  core/            crypto, settings, audit, time; modules.ts: ServerModule, which modules are active
  knowledge/       the shared index for search: source.ts (what modules add, collections, noteChanged), indexer.ts
                   (the worker's index job), search.ts (by words and meaning), semantic/ (pgvector, embeddings),
                   excerpt.ts (what a bot reads of a long document)
  agents/          AI apps: oauth/ (authorization server: clients, flow, routes, rate limits), mcp/ (the
                   /mcp endpoint, its tools and ModuleTools for modules), credentials.ts (hashed tokens, agent access), apps.ts;
                   bots: service-tokens.ts, knowledge-api.ts (POST /api/v1/knowledge/search);
                   activity.ts (the log of what apps and bots asked)
  worker/          scheduled jobs: the directory sync, the index for search and the jobs of the modules
  http/            app factory, middleware (requireUser/requireAdmin/requireSuperadmin), errors, module-gate.ts (404 while a module is off)
  modules/         index.ts lists every module. Core: meta.ts, people.ts, ai.ts, search.ts, agents.ts.
                   Modules admins can turn off, a folder each with index.ts, routes.ts, schema.ts:
    connections/   Google and Notion (sources.ts), personal CRM lookup (crm-*.ts), encrypted OAuth tokens (store.ts)
    brief/         the morning brief: prompt.ts (data, prompt, reply → links), store.ts, write.ts, schedule.ts
    logbook/       the Logbook: rules.ts, process.ts, entries.ts, queries.ts
    meetings/      meeting logs: rules.ts (which meetings, who writes), commands.ts (every change, its event),
                   calendar.ts (the person's calendar), queries.ts, suggest.ts (AI), tools.ts, knowledge.ts
    handbook/      spaces and pages: pages/core.ts (every live change), changes/ (change sets, merge),
                   spaces/ (access.ts: who reads, visibility.ts: drafts), routes/, tools.ts, knowledge.ts, files.ts,
                   notion/ (a Notion export as a change set) and commands.ts
apps/web/src/      web app; modules/<id>/index.ts declares each module's pages, sidebar entries and cards
                   (app/modules.ts: WebModule); modules/index.ts lists them; components/ for Hub-specific views
packages/shared/src/  contracts, roles, locale
```

## Rules

- **Modules** (`docs/architecture.md`, Modules): new features go into a
  module, on both sides. A module uses another one only through its
  `index.ts` and never touches its tables; code outside `modules/` does not
  use modules. `npm run lint` checks this (`scripts/check-modules.mjs`). A
  module that can be turned off must still work when the modules it uses
  are off (check `moduleActive`), and keeps its data when it is off itself.
- **Contracts first.** Change a request or response in
  `packages/shared/src/api/` and use it on both sides; routes validate input
  with it (`jsonBody`, `queryOf`).
- **Access:** every route calls `requireUser`, `requireAdmin` or `requireSuperadmin` first; a
  module's `hooks` for other apps check the caller's signature or token
  first instead. Roles and teams come from the configured directory.
  Only local mode accepts explicit admin assignments. Never map by email.
  Reserve updates, integrations, directory sync and audit logs for superadmins.
- **Per-person accounts:** each person connects their own Google, Notion and CRM
  accounts. CRM lookup needs explicit consent for each AI client. Keep CRM
  names and queries out of shared search, logs, traces and briefs. Their tokens are stored with `encryptSecret`, never returned or
  logged, and only ever used for that person.
- **Stored credentials:** only through `encryptSecret`. Name a new column with
  them in the module's `secrets` (or `CORE_SECRETS` in `cli.ts`), or
  `rotate-secrets` misses it. Keep `core/envelope.ts`, `core/rotate-secrets.ts`
  and `core/envelope-vectors.json` the same as in the other Meldgrove apps.
- **Errors:** throw `AppError` helpers (`http/errors.ts`) with short, plain
  messages.
- **Logging:** `logger` with ids and codes; never email subjects, message
  texts, task names, email addresses, tokens or other personal data. No
  `console.*`, no `any`.
- **Sentry** gets no personal data: `redactErrorReport` and `redactLog`
  decide what reports and logs keep; no session replays.
- **Handbook:** live pages change only through `pages/core.ts`; AI apps
  write only into change sets (`spaceAbilities`). Every list, count and
  read of pages and change sets filters through `spaces/visibility.ts`
  (which spaces the person reads, drafts only for editors).
- **Logbook:** nothing is deleted (database triggers refuse it, except for
  never-submitted drafts); every change is an event in `logbook_events`.
  The process rules are pure functions in `modules/logbook/rules.ts`; the
  commands in `process.ts` check them again under a row lock.
- **UI components** come from `@meldgrove/ui/<name>`, including `cn`
  from `@meldgrove/ui/utils`. Fix shared components in `meldgrove/ui`.
  Keep Hub-specific composition in `apps/web/src/components/`.

## Database

Change the schema in `apps/server/src/db/schema/` (core) or the module's
`schema.ts`, then run
`npm run db:generate` and commit the migration. CI fails when they differ.

## Tests

- Unit tests next to the code (`*.test.ts`); integration tests
  (`*.int.test.ts`) use the PostgreSQL of `compose.dev.yaml` and
  `src/test/helpers.ts` (`resetDatabase`, `createUser`, `request`).
- API tests sign in with `vi.mock("../auth/resolve", () => import("../test/resolve-mock"))`.
- External services in tests: stub `fetch` (see `modules/connections/connections.int.test.ts`).
  The AI model: `setAiClientFactoryForTests` (see `modules/brief/brief.int.test.ts`); never a real model in tests.
  Never call real services in tests.
- End-to-end tests (`e2e/`) run a real browser against the built app and
  Keycloak.

## Commands

```sh
docker compose -f compose.dev.yaml up -d   # PostgreSQL (55460), Keycloak (8110)
cp .env.example .env.local
npm ci
npm run dev                                # web app http://localhost:5173, server :3000

npm run lint && npm run format:check && npm run typecheck && npm test
npm run test:integration
npm run build && npm run test:e2e
```

A push to main that passes CI builds `ghcr.io/meldgrove/hub:sha-<commit>`.
Deploying it requires a manual run for that commit. Releases: Actions → Release →
Run workflow (see `CONTRIBUTING.md`). No file holds the version.

## Content

UI text is in English and German (with "du"); short and plain. Every catalog
has both (`defineMessages` checks it). Never commit secrets, real personal
data or data from a real organisation: use `example.org` addresses.
