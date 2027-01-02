# Architecture

How the Hub works inside, for contributors. `AGENTS.md` has the code rules.

## Processes

One Docker image, one Node.js entry point (`apps/server/src/main.ts`);
`APP_ROLE` picks what runs:

- **web**: the Hono server: the JSON API under `/api/v1`, sign-in under
  `/api/auth` (Better Auth), the back-channel logout endpoint, health checks
  under `/-/`, and the built web app.
- **worker**: scheduled jobs: syncs roles and teams from Keycloak
  (`DIRECTORY=keycloak`) every `DIRECTORY_SYNC_MINUTES`, and runs the jobs
  of the modules: writes the morning briefs that are due and deletes old
  ones, every five minutes; keeps the readiness of Logbook proposals current
  as deadlines pass, every five minutes; syncs the Handbook's spaces from
  GitHub that are due, every minute. A module that is off skips its runs.
  Every minute it brings the shared index for search up to date
  ([Search](#search)).
- **migrate**: applies the Drizzle migrations under an advisory lock.
- **all**: web and worker in one process.

`node --import dist/instrument.mjs` starts Sentry before the app loads, so
HTTP, Hono, database and outgoing calls can be traced.

**Commands** for operators run in the same image with the server's
settings, as a separate entry point (`apps/server/src/cli.ts`, built to
`dist/cli.mjs`): `node apps/server/dist/cli.mjs <module> <command>`, e.g.
`docker compose exec web node apps/server/dist/cli.mjs handbook
import-notion …`. Without arguments it lists them. Each acts as the person
its `--as` names, with that person's rights; a module that is off refuses
its commands. `rotate-secrets` belongs to no module: it encrypts the stored
credentials of all modules again
([Changing ENCRYPTION_KEY](configuration.md#changing-encryption_key)).

**Stored credentials** go through `encryptSecret` (`core/crypto.ts`). Each value
names its format, and each format is one fixed algorithm
(`core/envelope.ts`, the same file in every Meldgrove server app). To change
the algorithm, add a format and its examples; write it only in a later
release, so a rollback can still read what is stored. A module names its
columns with credentials in `ServerModule.secrets`.

## Modules

The Hub is a modular monolith: one app, one database, one deploy, divided
into modules with clear walls between them.

- **Core** (always on): `meta` (the app's sign-in settings, the signed-in
  person, the module switches), `people` (people, teams, the directory and
  the audit log), `ai` (the installation's AI model), `search` (the shared
  index, [Search](#search)), `agents` (the consent screen, connected AI
  apps and service tokens, [AI apps](#ai-apps)), and on the web `overview`, `profile` (My
  settings) and `admin`.
- **Modules an admin can turn off** (`MODULES` in
  `packages/shared/src/api/modules.ts`): `connections` (each person's Google
  and Notion), `brief` (the morning brief), `logbook`,
  `meetings` ([Meetings](#meetings)) and `handbook` ([Handbook](#handbook)).

Each module lives in one folder on each side and declares what it adds:

- `apps/server/src/modules/<id>/index.ts`: a `ServerModule` (`core/modules.ts`)
  with its API routes (`api`), routes for other apps (`hooks`, at
  `/api/v1/hooks/<id>`: server to server, outside the same-origin API, each
  checking its caller itself, such as a signature), scheduled jobs (`jobs`),
  documents for search (`knowledge`), what it asks of people for their
  agenda (`agenda`, [Agenda](#agenda)), tools for AI apps (`mcp`) and
  commands for operators (`commands`, [Processes](#processes)); its
  tables are in `schema.ts` next to it. `modules/index.ts` lists every
  module; only `http/app.ts`, the worker and `cli.ts` read that list.
- `apps/web/src/modules/<id>/index.ts`: a `WebModule` (`app/modules.ts`) with
  its pages (`routes`; `adminRoutes` in the administration; `rootRoutes` outside the frame), sidebar
  entries (`nav` in the Hub's sidebar, `admin` in the administration's), overview cards
  (`overview`), cards on My settings (`settings`), sections on My tasks
  (`tasks`) and how the overview shows its agenda sources (`agenda`). `modules/index.ts`
  lists them; `router.tsx` hands the list to the app (`ModulesContext`), and
  the frame, the overview and My settings show the parts of the active
  modules (`useModules`).

Rules (`scripts/check-modules.mjs` checks them in `npm run lint`):

- A module uses another module only through that module's `index.ts`, which
  exports what the module offers others (the brief reads the day through
  `connections` and new decisions through `logbook`; `connections` asks the
  brief's `emailPicker` which emails are important). Never import another
  module's files or tables.
- Code outside `modules/` does not use modules; only the composition points
  read the list. Tests may set up data through any module.
- Each module owns the first segments of its API paths (`/logbook/...`,
  Connections `/connections/...` and `/overview/...`, the core `/agenda/...`); two modules with the
  same segment fail at start (`http/module-gate.ts`).

On and off: `settings.modules` stores the modules an admin turned off (no
row: every module is on, also new ones; IDs of modules the Hub no longer
has, such as `itkb`, are ignored and dropped with the next change). A
module is active when it is on and every module it needs is active
(`activeModules`). For a module that is
not active, the API answers 404 (`module_off`) for its paths and hooks, its jobs skip
their runs, `/me` leaves it out of `modules`, and the web app hides its
pages, sidebar entries and cards (`moduleRoute`/`requireModule` in
`routes/app.tsx`, `adminModuleRoute` in `routes/admin.tsx`). Its data stays; turned on again, everything is back.
Administration → Modules (`PUT /api/v1/modules/<id>`) switches them; the audit
log records each change.

Adding a module: add its id to `MODULES` (and `MODULE_REQUIRES` if it needs
another), create both folders with an `index.ts`, its tables in
`schema.ts`, and add it to both `modules/index.ts` lists. Its pages are
children of `moduleRoute("<id>")`, its administration pages of
`adminModuleRoute("<id>")`.

## Data

PostgreSQL holds everything. The core tables are in
`apps/server/src/db/schema/`; each module's tables in its own `schema.ts`
(`drizzle.config.ts` reads both).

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
- `briefs` holds each person's morning brief per day for 30 days, including
  text, links, meeting end times, email arrival times, model, token counts
  and status (writing, ready or failed).
  `brief_preferences` stores the schedule, selected sources and Gmail preview choice.
  A null source list keeps the original defaults and requires an active Google
  or Notion account for automatic briefs. An empty list pauses briefs.
- `settings`: the last directory sync, the AI model (its key encrypted), the
  modules that are off, the Logbook's periods and time zone.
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
- Older installations can have a private local archive of independent
  work from [the Projects upgrade](retired-work.md). No module reads it.
- `meetings`, `meeting_attendees`, `meeting_decisions`,
  `meeting_drafts`, `meeting_events`, `meeting_skips`, `meeting_reminders`,
  `meeting_dismissals`: Meetings
  ([Meetings](#meetings)). A log of the calendar has a unique `calendar_key`;
  deleting a log deletes its rows.
- `handbook_*`: the Handbook ([Handbook](#handbook)). `handbook_spaces`
  (with `access`: everyone or teams; `source`: pages, or git for a space
  from GitHub; `collection`: its name for bots), `handbook_git_sources` (a space's repository, directory and
  rules, the last synced commit and its files, the sync's state),
  `handbook_space_teams`,
  `handbook_space_members` (owners and editors), `handbook_pages` (the
  whole Markdown file and what is read from its frontmatter),
  `handbook_page_revisions` (every saved version), `handbook_page_links`
  and `handbook_redirects` (old paths), `handbook_change_sets` with their
  items and events, `handbook_edit_locks`, `handbook_drafts` (unsaved
  text) and `handbook_files` (uploads; their bytes are under `FILES_DIR`).
- `knowledge_*`: the shared index for search ([Search](#search)).
  `knowledge_documents` holds a copy of each document the modules offer
  (with who may read it, its collection, a weighted full-text
  `search_vector` in simple, English and German, and the text its vectors
  are of); `knowledge_queue`
  the documents that changed and wait for the worker; `knowledge_passages`
  (made by the worker with search by meaning, not by a migration) the
  vectors of their passages.
- `oauth_clients`, `oauth_grants`, `oauth_requests`, `credentials`: AI apps
  ([AI apps](#ai-apps)). The apps that registered, each person's consent
  for an app, sign-ins in progress, the apps' access and refresh tokens, and
  the service tokens of bots (SHA-256 hashes only); `credential_teams` the
  teams a superadmin added to a service token. `agent_activity`: what
  apps and bots asked (activity log).

## Sign-in, roles and teams

Better Auth runs the OpenID Connect flow with PKCE. The directory checks
the verified token against the configured issuer, client and subject.
`directory/access.ts` checks the pinned authority, role source and freshness
for sessions, connected apps, CRM and scheduled briefs: `currentStaff` in
queries, or `standing` (`current`, `old` or none) where an old check needs
another answer, such as 503 for an app's token renewal. Keycloak syncs on
a schedule and checks the person's groups at sign-in. Claim mode reads
groups on each sign-in. Local mode reads explicit admin assignments.
Losing access ends sessions and grants in the same transaction. The
`people` commands handle [reviewed identity changes](identity-and-access.md#review-staff-identities).

With [IAM passkeys](identity-and-access.md#iam-passkeys), Hub pins a
separate `native` authority on a fresh database. `directory/native.ts` checks
the IAM revision, groups and mapping against a stored fingerprint. Requests
and the worker refresh staff access through `/native/status`. Each browser
also checks its own `sid` and has a fixed expiry from `auth_time`. A successful
check records the request start time. Every protected read enforces an
absolute 15-minute limit. A signed logout for one `sid` ends that session.
A subject-only event removes personal grants, roles and teams together.
`native_logouts` records event IDs to make repeated deliveries harmless.
The encrypted ID token of each session travels to IAM only in a logout form.

## Connected accounts

`modules/connections/` connects each person's own Google and Notion accounts
(OAuth; Google with PKCE and offline access) and reads them for the
overview: `google.ts` and `notion.ts` call the providers, `store.ts` keeps
the tokens and refreshes them (once more when a provider rejects a token; a
provider that ends the access marks the connection for reconnecting).
`refresh.ts` makes sure that only one process at a time exchanges a
refresh token: it reserves the connection for 15 seconds
(`connections.refreshing_until`), asks the provider with a 10 second limit,
and saves the answer unless the person connected again meanwhile. No
database connection waits for a provider. `sources.ts` turns a connection into a part of the overview
with its state (`@hub/shared/api/overview`). `google.ts` reads every
calendar event into one shape (`CalendarEvent`): the people invited without
rooms, the person's answer, and whether it is with others (`withOthers`);
the day, Coming up, meeting prep and Meetings all read that shape
(`calendarOf`, `calendarEventOf`). For important emails it asks
the brief module for a picker while the brief is active. Without one, or
when the picker gives up, Gmail's marker decides. `google.ts` keeps the
newest matching unread inbox message per Gmail thread before selection.
The agenda uses the thread ID for the row and the picker uses the message
ID for its verdict. `dismissals.ts` keeps a per-connection hash of each
dismissed thread and its message timestamp in the Google connection's
`details`. The next dismissal prunes entries outside the one-day window.
Both the agenda and the displayed brief skip dismissed messages.

While emails are visible, Overview checks `GET /api/v1/overview/emails/revision`
every 30 seconds and on return to the tab. A matching revision lets it
reuse the rows after a single Gmail list request. Changes to the matching
message IDs or the connection, including dismissals, trigger a full read.
`agenda.ts` offers the Notion tasks with
a due date, the important emails and the meetings that need the person to
the [agenda](#agenda). `prep.ts` prepares a meeting with others
(`GET /api/v1/overview/meetings/<id>/prep`): it reads the one event with
its guests and description, names the Hub people among the guests (with
their teams) and sums up the rest by domain. It asks the
[index](#search) for strong matches (`strongMatches` in `knowledge/search.ts`).
Decisions can match by reference, every word of the title, or both words and
meaning. Handbook pages require a link to this Hub in the invitation or
the meeting title as a phrase in the page title. The overview
reads while the person looks and stores no message or meeting content.
It keeps Notion's task databases found so far because its search is incomplete.
Provider errors never carry response bodies.

## Agenda

`agenda/` (core) gathers what waits for a person. Each module names its
`AgendaSource`s in its `ServerModule` (`agenda`): the Logbook the steps
of My tasks, the Handbook the change sets to review in the person's
spaces, and Connections the Notion tasks with a due date,
important emails and unanswered invitations from tomorrow on
(`calendar`, kind `meeting`, action `answer`). A source returns
what is due until the last day asked for (overdue too), what waits without
a date, and how many open tasks it left out (`rest`, they are on My tasks). Code outside
`modules/` does not import modules, so the module list hands the sources
to `agenda/read.ts` when it loads (`setAgendaSources`).

`GET /api/v1/agenda/<source>?days=` reads one source for the signed-in
person (404 while its module is off). The overview asks each source of the
active modules on its own for today and the next 7 days, so a slow provider
only holds up its own items, and puts them in one order (`orderAgenda` in
`@hub/shared/api/agenda`: overdue, due today, waiting, emails, later).
**Needs you today** shows the person's own items up to today; **Coming up**
the rest by day. Each web module says how its sources look (`agenda` in its
`WebModule`: name, icon, first line, more below it such as a meeting's
prep, and what to show when the source cannot be read, such as a Connect
button). The morning brief reads selected agenda parts for today
with `readAgendaPart`. It reads Gmail and the calendar separately.

## Morning brief

`ai/` talks to the installation's model: `openai.ts` (Mistral, OpenAI and
OpenAI-compatible APIs) and `anthropic.ts` ask for a JSON object (structured
output where the API has it); `generateJson` validates the reply and asks
once more with the problem when it does not fit. `modules/brief/` writes the
brief. For each selected, active source, `write.ts` reads meetings and emails
through Connections, what needs the person today through the [agenda](#agenda)
and new decisions through the Logbook. It records unread sources separately.
For both scheduled and manual briefs,
`prompt.ts` turns the items into data with short IDs ("m1", "e1") and the prompt,
and maps the IDs in the reply back to the items' links, so links never come
from the model. Every new point must identify one of the supplied items.
Overview keeps the full calendar for comparing open time. The Meetings card
and brief generation both use `remainingMeetings` to skip ended events.
The displayed brief (`current.ts` in the web module) follows the calendar
and agenda that Overview already loaded. It matches links, uses meeting end
times and distinguishes replies in one conversation by arrival time. A
task's point keeps its agenda item (`item`: source and ID), because one
proposal can wait for several steps in turn. A point drops out only when
its source could be read for that day and no longer lists the item under
**Needs you today**. It hides the summary if any point drops out.
The stored brief stays intact. If a new brief mentions an item missing from
an older read, Overview reads that source once more.

`store.ts` claims a person's brief for a day with one
insert on the unique (person, date) index, so the worker and the **Write it
now** button never write it twice; a brief stuck in writing for ten minutes
counts as failed, and only the attempt that holds a brief can store its result. `schedule.ts` finds the briefs that are due.
`emails.ts` picks important emails for people who include Gmail, with one
request at a time per person. It keeps verdicts in memory per person,
language, preview choice and message. Both prompts use the same mail fields.
`model.ts` rechecks permissions before sending a request or correction. See
[Morning brief](morning-brief.md).

## Search

One search across the Hub, for people in the web app and for AI apps
([AI apps](#ai-apps)). Modules put their documents in a shared index; the
core searches it.

- **Sources.** A module offers its documents with `knowledge` in its
  `ServerModule`: a `KnowledgeSource` (`knowledge/source.ts`) returns one
  document by key (title, reference such as `LB-12`, path in the Hub,
  summary, text, status, date, short facts, readers), or null when it is
  gone or for nobody to find (Logbook drafts), and lists every key. In the transaction of every change the module calls
  `noteChanged(tx, "<module id>", key)`; the Logbook does it in
  `recordEvent`, which every change of an entry calls. A document from
  outside the Hub would have the address of its original as its path:
  search, AI apps and bots open the original.
- **Collections**: a document may also belong to a named collection
  (`collection` of the document, a column of `knowledge_documents`): the
  Handbook puts each page in its space's name for bots (`itkb`). Bots that
  ask for `sources` get the documents whose source or collection is one of
  them, by words and by meaning, and see the collection as the result's
  source. A collection is never a module's ID, and a module that is off
  hides its documents in collections too.
- **Readers** (`knowledge/readers.ts`): each document names who may read
  it: every member (`everyone`), or only some teams and people
  (`team:<id>`, `person:<id>`; the column `readers`). A reader holds keys
  too: a person (and the AI apps that act as them) holds `everyone`, their
  own and those of their active teams; a bot holds `everyone` and the
  teams of its service token. Admins hold no more than others. Every
  search and every read of a document (`findKnowledge`, `getDocument`)
  takes the reader's keys and keeps only documents that share one; the
  Logbook and Meetings offer their documents to everyone. The Handbook
  offers each page to the readers of its space, and
  drafts to the space's owners and editors. A change that may take readers
  away (a space's access, a removed member, a page under a draft, moved or
  in the trash, a deleted meeting log)
  calls `noteChanged(..., { narrowsAccess: true })`: the document then has
  no readers until the index job stores its new ones, so nobody who lost
  access finds it meanwhile.
- **Index job** (`knowledge/indexer.ts`, every minute): reads each queued
  document from its module and stores, updates or removes its copy in
  `knowledge_documents`. A queue row is removed only when it was not queued
  again meanwhile. A source that is new, or raises its `version`, gets every
  document queued; the documents of a source that no longer exists leave
  the index. An unchanged document keeps its `updated_at`.
  If a single document fails, the worker leaves it queued and retries that
  version after five minutes. A newer edit or a restart bypasses the delay.
  Database outages still pause the job. During a vector rebuild the worker
  also reads up to 100 text changes between embedding rounds.
- **By words** (`knowledge/search.ts`, ported from Connector): PostgreSQL
  full-text search in English, German and word for word. An exact reference
  (`LB-12`) comes first, then documents with every word, then by how many of
  the words they have. The words that matched are marked in the snippet.
  The query runs in a short transaction with a lower `random_page_cost`:
  PostgreSQL does not count the cost of reading every document's
  `search_vector`, so it would often read the whole table instead of the
  indexes (full text and `upper(ref)`).
- **By meaning** (with `EMBEDDINGS_URL`, `knowledge/semantic/`): after the
  index job, the worker cuts each new or changed document into passages of
  about 1,200 characters (each with the title in front), has the embedding
  service turn them into vectors and stores them in PostgreSQL with
  pgvector: `knowledge_passages` holds a row per passage (document, passage
  number, `halfvec` vector) with an HNSW index for cosine distance. The
  worker adds the extension `vector` and makes the table for the model's
  size (setting `semantic`); a new model makes it again, and every document
  is embedded again. A document's passages change in the transaction that
  marks it done, and a removed document takes them along (foreign key). A
  search embeds the query and finds the nearest documents (each once, by
  its nearest passage) in one SQL query that joins the documents and
  applies the same filter as by words (who may read it, active modules),
  within five seconds. Results by
  words and by meaning are fused (reciprocal rank fusion); precise results
  by words stay on top, and a document found by meaning shows the passage
  that matched. A quoted phrase or a word left out (`-wifi`) searches by
  words only. When the embedding service fails, or the database has no
  pgvector, search goes on by words and the worker tries again on its next
  run.
- **Modules that are off**: their documents stay in the index and current,
  but search leaves them out.
- **Member search** (`GET /api/v1/search?q=&limit=`) applies `source`,
  `type`, `team` (owning team ID), `from` and `to` before either search
  limits its results. Both dates are inclusive in `timeZone` (the person's
  setting or UTC if omitted). `GET /api/v1/search/filters` lists choices
  from readable documents of active modules. Each result identifies the
  matching reference, words, meaning or both search methods.
- **Replaced decisions** keep their status. The Logbook indexes the owning
  team ID and the next decision's key in `metadata._search`. Member search
  follows the chain outside the filters, checking readers at every step.
  These internal keys stay out of document reads
  (`GET /api/v1/search/documents/<source>:<key>`), AI apps and bots.
  See [Search](search.md) for the web app.

## AI apps

People connect Claude, Le Chat or ChatGPT to the Hub over the Model Context
Protocol (`docs/agents.md`). Ported from Connector (`agents/`).

- **Authorization server** (`agents/oauth/`, OAuth 2.1): metadata at
  `/.well-known/oauth-protected-resource/mcp` and
  `/.well-known/oauth-authorization-server`; apps register themselves
  (`/oauth/register`, RFC 7591) or name a client metadata document (an
  https `client_id`, fetched with SSRF protection and cached for an hour).
  `/oauth/authorize` checks the request (PKCE with S256, a registered
  redirect URI, the resource) and sends the person to the consent screen
  (`/oauth/consent`, signed in); errors before the decision are shown, never
  redirected. The code works once, for 60 seconds; `/oauth/token` gives an
  access token (`OAUTH_ACCESS_TOKEN_MINUTES`) and a refresh token
  (`OAUTH_REFRESH_TOKEN_DAYS`) that rotates on each use. A code or refresh
  token used twice ends what it gave. `/oauth/revoke` (RFC 7009). Each
  endpoint is rate-limited per client address.
- **Tokens** (`agents/credentials.ts`): `hub_at_…` and `hub_rt_…`, stored as
  SHA-256 hashes. An access token acts as its person with the role they have
  now. Access and refresh stop when the role expires, after seven days,
  two Keycloak sync intervals or 15 minutes without an IAM check.
  Disconnecting (My settings) ends the consent and every token.
- **MCP endpoint** (`agents/mcp/`, `/mcp`): stateless Streamable HTTP, JSON
  answers, bearer tokens only (no cookies, so outside `/api/v1` and its
  same-origin check). Without a valid token: 401 with
  `WWW-Authenticate: Bearer resource_metadata=…`, which starts the app's
  sign-in. Read-only tools on the shared index and the people list:
  `search` and `fetch` (the shape ChatGPT expects), `find_people`; and the
  tools of the active modules (`mcp` in a `ServerModule`, a `ModuleTools`
  of `agents/mcp/tools.ts`: its instructions and `register`). `http/app.ts`
  hands the module list to `mcpRoutes`; each request offers the tools of
  the modules active then.
- **Knowledge API for bots** (`agents/knowledge-api.ts`,
  `POST /api/v1/knowledge/search`): superadmins create service tokens
  (`hub_svc_…`, `agents/service-tokens.ts`, Administration → Service tokens)
  that act for no one and read what every member may read, and what the
  teams a superadmin added to the token read (`credential_teams`). Mounted before
  the same-origin API (bearer tokens only, server to server). With
  `sources`, only documents of these modules or collections. Each result
  carries the text a bot answers from: the whole document, or its start and
  the parts that matched (`knowledge/excerpt.ts`, ported from Connector).
- **Activity log** (`agents/activity.ts`, `agent_activity`): each MCP tool
  call and each search of the knowledge API records who (person or bot),
  the app, the action, the query, the number of results (null: the
  request failed) and the time taken, never the results; Administration →
  AI activity lists it. `ACTIVITY_LOG_DAYS` (90; 0 records nothing). A
  failed record is logged without the query and never fails the request;
  the request waits at most `RECORD_WAIT_MS` (1 s) for it, the write has a
  2 s lock and statement timeout, and at most half of `DATABASE_POOL_SIZE`
  log writes run at once (more are dropped with a warning).
- **Cleanup**: the worker removes expired sign-ins and tokens of AI apps,
  apps nobody connected within three days, and activity older than
  `ACTIVITY_LOG_DAYS`, every hour. Service tokens stay until a superadmin
  revokes them.

## Meetings

`modules/meetings/` ([Meetings](meetings.md)) reads each person's calendar
through the connections module (`calendarOf`, `calendarEventOf`)
when they look, like the overview, and stores a meeting only when someone
starts its log. A meeting's identity is its calendar key: Google's
`iCalUID` and the start of that occurrence (`originalStartTime` for a moved
one), the same in every attendee's calendar, so the first person who logs
it starts the one log (`onConflictDoNothing` on `calendar_key`); a series
is the `iCalUID` of a recurring event. `rules.ts` holds the pure rules
(which meetings are asked about, two working days, who writes and
deletes). `commands.ts` makes every change in a transaction under a row
lock, records it in `meeting_events` (notes before and after) and queues
the log for search; a stale save of the notes (`updatedAt`) or of the
transcript (`transcript_updated_at`) answers 409. The transcript stays out of
the search document and the AI prompt.
`suggest.ts` asks the AI model for decisions only. Of those present, it
sends only internal people's names.
`calendar.ts` filters the overview by personal reminders (Google's
`recurringEventId`) and dismissed dates (event ID) in that person's
calendar. The Meetings page and AI apps still get all eligible dates in
their respective time windows. `tools.ts` lets AI apps read logs and add
drafts. The hourly `meetings-retention` job deletes logs older than the admin's
limit and skips and dismissals older than 60 days.

## Handbook

`modules/handbook/` ([Handbook](handbook.md)), moved from the Handbook app.
`pages/core.ts` is the only writer of live pages: create, save, move,
delete and restore, each under row locks, with a revision, the links read
from the text and the pages queued for search. The writes of one space run
one after another: each locks the space first, then its pages. `changes/` holds change sets
(`model.ts`: who may do what; merge, revert and the three-way merge from
`@hub/shared/handbook/merge`). `spaces/access.ts` decides who reads a space
(`readableSpace`: for everyone, or a member, or in an active team of it)
and what they may do there (`spaceAbilities` in `@hub/shared/handbook/roles`:
admins choose owners and access but read and edit like everyone else; AI
apps only propose). `spaces/visibility.ts` turns that into the SQL
conditions every list, count and read uses: drafts, the pages below them,
the trash and change sets that touch them only for the space's editors.
`handbook_page_revisions.published` records which revisions readers could
read: the first write of a transaction (`notePublished`) marks the newest one
of every page they see at that point. `Visibility.revisions` keeps the others
from them, also after the page is published.

The routes (`routes/`) act as a `Principal` (`principal.ts`): the signed-in
person in the web app, or, for the MCP tools, the person an AI app acts for.
`tools.ts` runs each tool through the same routes in the process
(`client.ts`; the app's requests are marked in memory, never by a header),
so apps get the same checks, and logs each call (`withActivity`).
`GET /api/v1/handbook/pages?q=&space=` finds live pages by title or path
for the editors' link pickers, through the same visibility.
`knowledge.ts` offers live pages to the shared index (key: the page's ID)
with their readers and the space's name for bots (its collection); changes
to a space's access, people or name for bots queue all its pages. Uploads are files under `FILES_DIR` (`files.ts`); the worker's
`handbook-prune` job ends stale edit locks and removes uploads nothing used.

`git/` keeps spaces from GitHub ([Handbook](handbook.md#spaces-from-github))
in step with their repositories. `github.ts` reads them as the GitHub App:
an RS256 JWT signed with its private key (jose) gets an installation token
for one repository with read access to its contents, kept until shortly
before it ends; then the default branch's head, its tree and the blobs.
`import.ts` turns the tree into pages with pure functions (which files,
page paths, the filters, frontmatter, links) and names the files it still
has to download: only those whose blob changed since the last sync, and none
for the same commit. `IMPORT_VERSION` there names what the import makes of
a file; raise it when that changes, and each space reads all its files once
more at its next sync (`lastImport`). Images of the pages point at the Hub
(with their `#part`, such as an SVG fragment), and each file's state notes
the images its page
shows and their blobs from the tree. `images.ts` serves them
(`GET /api/v1/handbook/spaces/<space>/git/raw/<path>`): only an image that
a page the person sees shows, read from GitHub at the synced commit, with
its blob as ETag (`private, no-cache`), so the browser asks again and an
image costs a GitHub call only when its content changed, not after every
commit. `sync.ts` is the worker's
`handbook-git-sync` job (Sentry monitor `hub-handbook-git-sync`): every
minute it takes the spaces asked for or not checked for a day, one at a
time under an advisory lock, downloads the changed files a few at a time
and writes the pages in one
transaction through `pages/core.ts` (author "GitHub", via `git`): parents
first, deletions deepest first. A space from GitHub is read-only through
`spaceAbilities` (`readOnly`), so every write path refuses it. `hooks.ts` is
the GitHub App's webhook (`POST /api/v1/hooks/handbook/github`): it checks
`X-Hub-Signature-256` in constant time before it reads the body, and a push
to a default branch marks the repository's spaces for the next run.
`source.ts` keeps each space's repository, filters and the state of the
last sync (commit, default branch, each file's page); a page's file on
GitHub (`gitFileUrl` in the page API) is the file whose state names the
page's path, on that branch. A failed sync stores its code (`GitHubError`
codes and the sync's own, listed as `GIT_SYNC_ERROR_CODES` in the shared
contract), what it names (repository, GitHub's status) and the text in
English; the web app says the code in the person's language, and any other
code as a failed sync. Each file that cannot be a page is stored the same
way (`GIT_SKIP_CODES`: the code, what it names, the reason in English); for
`text_refused` the web app adds the Handbook's own words, which name the line.

`notion/` moves a Notion export into a space
([Handbook](handbook.md#moving-pages-in-from-notion)), through the
commands of `commands.ts`. `convert.ts` turns the export's files into page
files with pure functions (the tree of pages and databases, paths, titles,
links, callouts, databases as tables); `import.ts` reads the zip (fflate,
at most 1 GB unpacked), stores the linked images and attachments as
uploads (`files.ts`), and writes the pages into one change set through
`changes/service.ts`, as the person named (channel `cli`, client "Notion
import"), then asks for review. Nothing is live before an editor merges it.

## Back-channel logout

At sign-in, the session keeps the `sid` claim of the ID token
(`auth/auth.ts`). The provider posts a logout token to
`/api/auth/backchannel-logout`; `auth/backchannel.ts` checks it (signature
with the keys from the provider's `jwks_uri`, issuer, audience, age, the
logout event, no nonce) and deletes the sessions with that `sid`, or every
session of the person with that `sub` (`users.directory_id`).

## Web app

`apps/web/src/modules/<id>` holds each module's pages, queries and texts
(`overview` with My tasks, `profile`, `admin`, `connections`, `brief`,
`logbook`, `meetings`, `handbook`); see [Modules](#modules).
The Handbook's editors take the whole window (the module's `rootRoutes`,
outside the frame), and old `/s/<space>/<path>` links redirect. The administration is an area of its own beside the Hub
(`routes/admin.tsx`): its pages at `/admin/…` sit in their own frame with
a sidebar of the modules' `admin` entries, and its route lets only admins
in. Admins open it from the right of the Hub's header. The first
breadcrumb and the cross both return to the last Hub page with its query
parameters, or to the overview on a direct visit (`components/layout/app-layout.tsx`).
A page adds steps below its sidebar entry to the breadcrumbs
with `usePageCrumbs` (`app/page-crumbs.ts`). Every action that changes
pages follows the space's `abilities`, so a space from GitHub offers none;
its repository, sync and filters are in `modules/handbook/git/`.
The Logbook's pages (`/logbook`, `/admin/logbook`) show what the server
allows: each entry and proposal comes with the viewer's permissions, and the
forms use the shared zod schemas through react-hook-form. `routes/app.tsx` loads the
signed-in person and gates pages by role (`requireRole`) and module
(`requireModule`); the server checks access again on every request. The published package
`@meldgrove/ui` supplies the theme, shared components and app frame.
Hub defines navigation, the return link from administration and the
searchable option picker. Texts come in English and
German (`defineMessages`); `<UIProvider>` in the root route sets the
person's language.

The first visit loads only the frame and the page that is open. Every page,
overview card and agenda part is a file of its own (`lazyComponent` in
`lib/lazy.ts`), so name them that way in `routes.tsx` and `index.ts`; a
normal import there puts the code, and large libraries such as the editors
and Markdown, into the first download. A route's `loader` gets the code
before the page shows (`code(Page)`), also when a link is hovered, and the
main pages start reading their data at the same time (`prefetchQuery`),
but never on hover.
Small files that several pages share are in one file, `common`
(`vite.config.ts`). The build stores a Brotli and a gzip copy of each file
(`scripts/compress-assets.mjs`), which the server sends to browsers that
accept it; answers of the API are not compressed.

A change in the Handbook shows in many places (trees, recent changes, change
sets, tags), so every write ends with `refreshHandbook` (`page/queries.ts`):
what is on screen reads again now, the rest when it is opened. The page
editor and the new-page form save suggestions through `useSuggestion`
(`page/use-suggestion.tsx`): the title dialog of a new change set, the save,
and sending it for review once the change is in it.

The browser reads a page's data again in the background. When such a read
fails, the page keeps what it has: it shows its error only while there is
nothing to show (`loadError` in `lib/query.ts`), so an open form never
disappears with the text typed in it.

A read can also bring news: someone else moved a proposal on, so the person
may no longer do what they write a text for. The Logbook keeps the text then
too. `FormDialogs` (`logbook/form-dialog.tsx`) holds a page's open dialog
above everything that is read again; a `FormDialog` only has its button, its
first values, its fields and its request at its place in the page. The dialog
keeps what it was opened with, such as the version read, and the server says
whether the action is still possible. The decide page and the draft's editor
stay once they are open.

A form whose text is not saved yet says so with `useUnsavedInput`
(`app/unsaved-input.tsx`): the Handbook's editors, change set comments and
space settings, the Logbook's forms and dialogs, and a meeting's notes,
transcript and decisions. The Hub then asks before a link, the browser's
Back, closing the tab or signing out takes the page away. New forms with more
than a line of text use it too.

An answer of 401 means the session has ended. The Hub drops what it has read
and shows the sign-in page. A page with unsaved text stays instead, under a
cover that hides it and makes it unreachable (`app/session-ended.tsx`). The
person signs in again in a new tab; then the cover goes, and the text is
still there. When somebody else signs in, or the person gives the text up,
the page loads again from the start. A covered page sends nothing, because a
draft of its text would go to whoever signs in next: requests that don't use
`api` go through `send` (both in `lib/api.ts`). None of the text is kept in
the browser's storage.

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
