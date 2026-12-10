# Architecture

How the Hub works inside, for contributors. `AGENTS.md` has the code rules.

## Processes

One Docker image, one Node.js entry point (`apps/server/src/main.ts`);
`APP_ROLE` picks what runs:

- **web**: the Hono server: the JSON API under `/api/v1`, sign-in under
  `/api/auth` (Better Auth), the back-channel logout endpoint, health checks
  under `/-/`, and the built web app.
- **worker**: scheduled jobs: syncs roles and teams from Keycloak
  (`DIRECTORY=keycloak`) every `DIRECTORY_SYNC_MINUTES`; writes the
  morning briefs that are due and deletes old ones, every five minutes;
  keeps the readiness of Logbook proposals current as deadlines pass, every
  five minutes.
- **migrate**: applies the Drizzle migrations under an advisory lock.
- **all**: web and worker in one process.

`node --import dist/instrument.mjs` starts Sentry before the app loads, so
HTTP, Hono, database and outgoing calls can be traced.

## Data

PostgreSQL holds everything.

- `users` (+ Better Auth's `sessions`, `accounts`, `verifications`):
  everyone the sign-in or the directory sync knows, with their `role`
  (null: no access), where it came from, their language and time zone.
  `sessions.oidc_sid` is the provider's session, for back-channel logout.
- `teams` and `user_teams`: the subgroups of `GROUP_TEAMS` and who is in
  them. A team that is gone at the provider stays, inactive.
- `connections`: the Google and Notion accounts each person connected, with
  their tokens (encrypted with `ENCRYPTION_KEY`), the granted permissions and
  whether the person has to connect again. `connection_requests`: attempts
  in progress (the OAuth `state`, the PKCE verifier), for ten minutes.
- `briefs`: each person's morning brief per day (what the model wrote,
  the model, tokens; writing, ready or failed), kept 30 days.
  `brief_preferences`: when each person wants it (no row: the default).
- `settings`: the last directory sync, the AI model (its key encrypted), the
  Logbook's periods and time zone.
- `audit_log`: directory syncs and changes by admins.
- `logbook_*`: the Logbook (`docs/logbook.md`). `logbook_entries` holds every
  entry (number `LB-<n>`, type, status, impact, owning team, a weighted
  full-text `search_vector` in simple, English and German); decisions,
  outcomes, revisions of updates and learnings, addenda, links between
  entries, teams and tags hang off it. Proposals add `logbook_proposals`,
  `logbook_versions`, `logbook_participants` and `logbook_responses`.
  `logbook_events` records every change. People are `users` with a role,
  teams are `teams`. Triggers refuse deletes (and changes to
  revisions, addenda and events), except for never-submitted drafts.

## Sign-in, roles and teams

Better Auth runs the OpenID Connect flow (generic OAuth, PKCE). Before a
session starts, the directory module (`directory/index.ts`) decides the role
and the teams: from the Keycloak Admin API (`DIRECTORY=keycloak`) or from the
groups claim of the verified ID token or the userinfo response
(`DIRECTORY=oidc`), with `ADMIN_EMAILS` first. No role, no session. With
Keycloak, it also syncs everyone in the groups, and every team, on a
schedule; people who left every group lose their role, and accounts bound
to another Keycloak user are skipped, never taken over. Only this module reads
`DIRECTORY`. `auth/resolve.ts` turns a session into the request's principal
and checks the role on every request.

## Connected accounts

`connections/` connects each person's own Google and Notion accounts
(OAuth; Google with PKCE and offline access) and reads them for the
overview: `google.ts` and `notion.ts` call the providers, `store.ts` keeps
the tokens and refreshes them (under a row lock, once more when a provider
rejects a token; a provider that ends the access marks the connection for
reconnecting), `sources.ts` turns a connection into a part of the overview
with its state (`@hub/shared/api/overview`). The overview reads when the
person looks and stores nothing it read; Notion's task databases found so
far are kept, because its search is not complete. Provider errors never
carry response bodies.

## Morning brief

`ai/` talks to the installation's model: `openai.ts` (Mistral, OpenAI and
OpenAI-compatible APIs) and `anthropic.ts` ask for a JSON object (structured
output where the API has it); `generateJson` validates the reply and asks
once more with the problem when it does not fit. `brief/` writes the brief:
`write.ts` reads the person's sources (`connections/sources.ts`),
`prompt.ts` turns them into data with short IDs ("m1", "e1") and the prompt,
and maps the IDs in the reply back to the items' links, so links never come
from the model. `store.ts` claims a person's brief for a day with one
insert on the unique (person, date) index, so the worker and the **Write it
now** button never write it twice; a brief stuck in writing for ten minutes
counts as failed, and only the attempt that holds a brief can store its result. `schedule.ts` finds the briefs that are due. See
[Morning brief](morning-brief.md).

## Back-channel logout

At sign-in, the session keeps the `sid` claim of the ID token
(`auth/auth.ts`). The provider posts a logout token to
`/api/auth/backchannel-logout`; `auth/backchannel.ts` checks it (signature
with the keys from the provider's `jwks_uri`, issuer, audience, age, the
logout event, no nonce) and deletes the sessions with that `sid`, or every
session of the person with that `sub` (`users.directory_id`).

## Web app

`apps/web/src/modules/<area>` holds each area's routes, pages, queries and
texts (`overview`, `connections`, `logbook`, `people`, `admin`, `profile`).
The Logbook's pages (`/logbook`, `/admin/logbook`) show what the server
allows: each entry and proposal comes with the viewer's permissions, and the
forms use the shared zod schemas through react-hook-form. `routes/app.tsx` loads the
signed-in person and gates pages by role (`requireRole`); the server checks
access again on every request. `src/ui/` holds the components (shadcn/ui
with the Meldgrove theme) and the app frame. Texts come in English and
German (`defineMessages`); `<UIProvider>` in the root route sets the
person's language.

## Database restarts

When PostgreSQL restarts, the worker logs a warning and tries again after 5,
10, 20, then every 30 seconds (`db/outage.ts`); a scheduled job tries for up
to 5 minutes, then waits for its next run. A database unreachable for more
than 5 minutes is an error in Sentry, once per outage.

## Sentry

Errors, warnings and errors as logs, traces (with
`SENTRY_TRACES_SAMPLE_RATE`) and cron check-ins. `redactErrorReport` and
`redactLog` in `packages/shared/src/error-reports.ts` keep only code
locations, error types, ids and codes: no personal data, request data or
error messages. Builds upload source maps found by debug IDs
(`scripts/inject-debug-ids.mjs`).
