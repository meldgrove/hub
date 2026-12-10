# AGENTS.md

Meldgrove Hub is a self-hosted start page for small organisations: each
person's day at a glance (meetings, important emails, open tasks, important
decisions, a morning brief), people and teams from the identity provider,
and the Logbook (updates, decisions, learnings and the consent process;
`docs/logbook.md`). User documentation is in `docs/`; contributor setup is
in `CONTRIBUTING.md`; how it works inside is in `docs/architecture.md`.

## Stack

npm workspaces, Node.js 26, strict TypeScript.

- `apps/server`: Hono (API under `/api/v1`), Better Auth (OIDC sign-in under
  `/api/auth`), jose (back-channel logout tokens), Drizzle ORM on PostgreSQL,
  pino logs, Sentry, Vitest.
- `apps/web`: Vite + React 19, TanStack Router and Query, Tailwind CSS 4,
  shadcn/ui components in `src/ui/` (copied from the Meldgrove UI kit and
  owned by this app), react-hook-form with zod. English and German.
- `packages/shared` (`@hub/shared/*`): zod schemas of the API
  (`api/*.ts`), roles, languages and time zones, error report redaction.

One Docker image runs every process: `APP_ROLE` = `all | web | worker | migrate`.

## Layout

```
apps/server/src/
  main.ts          entry; APP_ROLE selects the processes
  instrument.ts    starts Sentry before the app loads (node --import)
  config.ts        every environment variable (zod); read only via config()
  db/schema/       Drizzle schema (auth.ts, app.ts, logbook.ts); db/client.ts, db/migrate.ts
  auth/            Better Auth, session → principal, back-channel logout
  directory/       roles and teams from groups (index.ts): Keycloak Admin API or groups claim, ADMIN_EMAILS
  connections/     each person's Google and Notion: OAuth, tokens (store.ts), reading the overview (sources.ts)
  ai/              the installation's AI model: provider clients, generateJson, settings (key encrypted)
  brief/           the morning brief: prompt.ts (data, prompt, reply → links), store.ts, write.ts, schedule.ts
  worker/          scheduled jobs (directory sync, morning briefs, Logbook readiness)
  http/            app factory, middleware (requireUser/requireAdmin), errors
  modules/         one file per API area; larger areas get a folder (logbook/)
apps/web/src/      web app; modules/<area> holds each area's pages; ui/ the components
packages/shared/src/  contracts, roles, locale
```

## Rules

- **Contracts first.** Change a request or response in
  `packages/shared/src/api/` and use it on both sides; routes validate input
  with it (`jsonBody`, `queryOf`).
- **Access:** every route calls `requireUser` or `requireAdmin` first. Roles
  and teams come from groups only; the app never edits them.
- **Per-person accounts:** each person connects their own Google and Notion
  accounts. Their tokens are stored with `encryptSecret`, never returned or
  logged, and only ever used for that person.
- **Errors:** throw `AppError` helpers (`http/errors.ts`) with short, plain
  messages.
- **Logging:** `logger` with ids and codes; never email subjects, message
  texts, task names, email addresses, tokens or other personal data. No
  `console.*`, no `any`.
- **Sentry** gets no personal data: `redactErrorReport` and `redactLog`
  decide what reports and logs keep; no session replays.
- **Logbook:** nothing is deleted (database triggers refuse it, except for
  never-submitted drafts); every change is an event in `logbook_events`.
  The process rules are pure functions in `modules/logbook/rules.ts`; the
  commands in `process.ts` check them again under a row lock.
- **UI components** live in `apps/web/src/ui/` (`@/ui/components/<name>`,
  `cn` from `@/ui/lib/utils`). Fix or add them there.

## Database

Change the schema in `apps/server/src/db/schema/`, then run
`npm run db:generate` and commit the migration. CI fails when they differ.

## Tests

- Unit tests next to the code (`*.test.ts`); integration tests
  (`*.int.test.ts`) use the PostgreSQL of `compose.dev.yaml` and
  `src/test/helpers.ts` (`resetDatabase`, `createUser`, `request`).
- API tests sign in with `vi.mock("../auth/resolve", () => import("../test/resolve-mock"))`.
- External services in tests: stub `fetch` (see `modules/connections.int.test.ts`).
  The AI model: `setAiClientFactoryForTests` (see `modules/brief.int.test.ts`); never a real model in tests.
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

Each commit on main that passes CI is built as `ghcr.io/meldgrove/hub:sha-<commit>`
and `:main` (`.github/workflows/deploy.yml`). Releases: Actions → Release →
Run workflow (see `CONTRIBUTING.md`). No file holds the version.

## Content

UI text is in English and German (with "du"); short and plain. Every catalog
has both (`defineMessages` checks it). Never commit secrets, real personal
data or data from a real organisation: use `example.org` addresses.
