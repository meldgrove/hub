# Context

The words the Hub, its code and its reviews use for the same things, and the
decisions that shape it. [Architecture](architecture.md) explains how the
pieces work together.

## Domain language

### The Hub and its modules

**Hub**: one self-hosted app for a small organisation: each person's day at
a glance, people and teams, and shared places such as the Logbook. One
image, one database, one deploy. _Avoid_: portal, intranet, platform.

**Module**: a part of the Hub with its own folder on the server and in the
web app (`modules/<id>/`). It owns its API paths, tables, scheduled jobs,
pages, sidebar entries and cards. _Avoid_: service, app, plugin, feature
(for the unit of code).

**Core**: the modules that are always on: the overview, people and teams,
My settings, the administration, the AI model, sign-in.

**Module that can be turned off**: one listed in `MODULES`
(`packages/shared/src/api/modules.ts`): Connections, the morning brief, the
Logbook, the IT knowledge base, Projects and the Handbook.

**Enabled**: the admin's switch for a module (Administration → Modules).
New modules start enabled.

**Active**: enabled, and every module it **needs** is active too. Only an
active module shows, answers its API and runs its jobs. A module that is
not active keeps its data.

**Needs** (`MODULE_REQUIRES`): a module that only works with another one:
the morning brief needs Connections.

**Index** (`modules/<id>/index.ts`): the one file other code may use of a
module: its definition and what it offers other modules. _Avoid_: reaching
into another module's files or tables.

**Module list** (`modules/index.ts`): every module, on each side. Only the
composition points read it: `http/app.ts` and the worker on the server,
`router.tsx` in the web app.

**Hook**: a module's route for another app, server to server, at
`/api/v1/hooks/<module id>` (the IT knowledge base's webhook). It checks
its caller itself (a signature), since there is no session. _Avoid_:
callback (that is a sign-in's return), integration.

**Overview card**: what a module adds to the overview: next to the
greeting (`header`), across the width (`top`) or in the two columns
(`grid`). **Settings card**: what a module adds to My settings.

### Search

**Search**: one search across the Hub (core), by words and, when set up,
by meaning. _Avoid_: semantic search (for the whole), lookup.

**Shared index** (`knowledge_documents`): the copy of every document the
modules offer for search, each with its readers. _Avoid_: index (that is a
module's `index.ts`), knowledge base.

**Readers**: who may read a document: every member, or only some teams and
people. Every search and read filters by them, also by meaning. _Avoid_:
permissions, visibility (for documents).

**Document**: one thing in the shared index, e.g. a Logbook entry. Its ID
is `<source>:<key>`. A document from outside the Hub (an IT knowledge base
page) opens its original. _Avoid_: item, record, hit (a hit is a search
result).

**Source**: a module that offers documents (`knowledge` in its
`ServerModule`).

**By meaning**: search with vectors (an embedding model; PostgreSQL keeps
them with pgvector) that finds documents without their words. _Avoid_: AI search.

### AI apps

**AI app**: Claude, Le Chat, ChatGPT or another app that a person connects
to the Hub over MCP, to search and read it for them. _Avoid_: agent (in
texts for people), bot, integration.

**Connect** / **disconnect**: a person allows an AI app on the consent
screen (`oauth_grants`), and ends it in My settings. _Avoid_: authorize,
install.

**Access token**: what an AI app sends with each request (`hub_at_…`); it
acts as its person, with the role they have now. _Avoid_: API key.

**Bot**: a program of the organisation that uses the Hub without a person,
such as Crew. _Avoid_: AI app (that is a person's), agent.

**Service token**: what a bot sends with each request (`hub_svc_…`); an
admin creates it, it acts for no one and reads what every member may read,
and what the teams an admin added to it read.
_Avoid_: API key, admin token.

**AI activity**: the log of what AI apps and bots asked (searches, opened
documents, people looked up), never what they got. _Avoid_: audit log (that
records admins' changes), usage, tracking.

**IT knowledge base**: a site of Markdown pages that sends them to the Hub
(the `itkb` module). The Hub keeps only the pages every member may read.
_Avoid_: knowledge base alone (too close to the shared index).

**Module tools** (`mcp` in a `ServerModule`): the tools a module adds to the
MCP server, offered while it is active (Projects: `create_task` and more).

### Projects

**Project**: work with a goal, an owner, members and tasks, shown as
`P-<number>`. Every member sees every project. _Avoid_: initiative, board
(that is a view of its tasks).

**Task**: one piece of work in a project, shown as `T-<number>`, with a
status (to do, in progress, blocked, done), an assignee and a due date. A
Logbook "task" on My tasks is something a proposal asks of a person; a
project task is work. **Archived**: taken out of its project, never
deleted. _Avoid_: ticket, issue, to-do.

**Board**: a project's tasks in a column per status; moving a card changes
the task's status. A view of the tasks, like the list. _Avoid_: kanban (in
texts for people), lane.

**Instructions for AI**: what an AI app reads first when it works on a
project. _Avoid_: prompt, system prompt.

**History**: every change to a project, its tasks and comments: who, when,
before and after, and the AI app that made it ("AI for Ada, via Claude").
_Avoid_: audit log (that records admins' changes), activity (that is what
AI apps asked).

**Undo**: a new change that reverts one change of a task, while nobody
changed the same fields since. _Avoid_: rollback, revert (in texts for
people).

**My tasks**: one page with what the modules ask of the signed-in person
(`tasks` in a `WebModule`): open project tasks and Logbook proposals.

### People and access

**Person**: someone the sign-in or the directory sync knows (`users`). With
a role, they have access. _Avoid_: user, for people in the domain.

**Role**: member or admin, from groups at the identity provider. The Hub
never edits roles.

**Team**: a subgroup of the teams group at the identity provider.

### The day

**Connection** (connected account): a person's own Google or Notion
account, which the Hub reads only for that person. The Connections module
holds them.

**Day**: the person's meetings, important emails and open tasks today,
read from their connections when they look; nothing of it is stored.

**Morning brief**: a short summary of the day by the installation's AI
model, at each person's time, with new decisions from the Logbook while it
is active.

**AI model**: the one model an installation sets up for every module that
writes with AI.

### The Logbook

**Entry**: an update, decision or learning, shown as `LB-<number>`. Never
deleted; only a draft that was never submitted can be discarded.
**Impact**: small, medium or large; a large decision is an **important
decision**.

**Proposal**: an entry decided in the **consent process**: feedback, then
the objection round, then the **decider** publishes, rejects, or the
proposer withdraws. See [Logbook](logbook.md).

### The Handbook

**Space**: one part of the Handbook, a team's or one for everyone, with its
pages, page types and properties. **Access**: who reads it, everyone or
chosen teams (and its owners and editors). _Avoid_: wiki, workspace,
folder.

**Owner**, **editor**: the people of a space. Admins choose owners; owners
choose editors. Editors change pages directly; everyone else who reads the
space is a **reader** and suggests changes. Admins read and edit like
everyone else. _Avoid_: maintainer, member (for a space).

**Page**: one Markdown file with frontmatter in a space, with a path in its
tree (`it/onboarding/laptop`). A **draft** page, and every page below it,
is only for the space's editors until it is published. _Avoid_: document,
article, note.

**Revision**: one saved version of a page. _Avoid_: version (in code).

**Change set**: suggested changes to pages of one space, which an editor
reviews and merges at once. AI apps only ever write into change sets.
_Avoid_: pull request, proposal (that is the Logbook's), draft.

**Upload**: an image or file stored in a space and linked from pages.
_Avoid_: attachment (in code), asset.

## Decisions

### 2026-12-11: The Hub is a modular monolith

**Context.** On 2026-12-09, one Hub replaced eight separate Meldgrove apps
(Logbook, Library, Handbook, Helpdesk, IAM, Connector, Support Agent,
Backups). Each of them needed its own sign-in client, server, deploy,
backups, monitoring and updates, a shared UI package and an updater; the
Connector, webhooks and SCIM existed mostly to join their data. Much more is
planned for the Hub: tasks, project management, a meetings log, the
Handbook, the Library, tickets, AI chat and search across all of it. One app
for everything risks a tangle; many small services bring the old cost back.
_Amended 2026-12-11: the Library stays a separate app for now (see "The
Handbook becomes a module; the Library stays separate")._

**Decision.** One app, divided into modules with walls between them:

- Every feature is a module, on both sides, with its own tables.
- A module uses another one only through its index; code outside
  `modules/` does not use modules. `npm run lint` checks this
  (`scripts/check-modules.mjs`).
- Each module owns the first segments of its API paths.
- Admins turn off the modules their organisation does not use. A module
  that is not active disappears for everyone and stops its jobs; its data
  stays.

**What goes where.**

- Into the Hub: features for the same people that need the Hub's people,
  teams, permissions, search or AI brief, and have no good existing tool,
  or follow a process of their own (the Logbook's consent process).
- Shown in the Hub, not rebuilt: what good tools already do (tasks and
  project management in Notion, the calendar in Google). The Hub reads them.
  _Amended 2026-12-11: projects and tasks move into the Hub (see the next
  decision); the calendar stays in Google, and each person's Notion tasks
  still show on the overview._
- Separate apps: AI agents and bots with their own runtime (an AI chat in
  the Hub talks to them), backups (kept apart on purpose), and apps for
  people outside the organisation.

**When a module moves out.** Only when one of these holds: it must keep
running while the Hub is down, it serves people outside the organisation,
its work is heavy or risky for the rest, or another team owns it. Its
walls make the move cheap.

**Alternatives.** Separate apps per feature: the setup the Hub replaced,
with the cost above. One app without walls: quick at first, but every new
feature would reach into the others' code and tables, and no part could be
turned off or moved out.

**Consequences.** Features that combine modules (decisions in the brief)
are a function call, not glue between apps. A module must keep working
when the modules it uses are off. Adding a module: see
[Architecture](architecture.md#modules).

### 2026-12-11: Projects and tasks move into the Hub

**Context.** The modular-monolith decision kept tasks and project
management in Notion, read by the Hub. The Hub is to become the
organisation's app and, in the long term, replace Notion for project
management. People want to do real project work with AI help: their AI app
should read a project and change its tasks, not only find context. Notion's
data is per person (each person's own connection), so an AI app on the Hub
cannot change it for the organisation, has no shared history of who changed
what, and cannot be undone in one place.

**Decision.** Projects, tasks, comments and their history are a module of
the Hub (`projects`), which admins can turn off:

- Every member sees every project; its owner, members and admins change
  it, and a task's assignee changes that task. No private projects.
- AI apps change tasks over MCP as their person, through module tools
  (`mcp` in the `ServerModule`). They never delete or archive.
- Every change is an event with the AI app that made it; people undo a
  change of a task while nobody changed the same fields since.
- Bulk changes are capped instead of drafted: one task per tool call, at
  most 50 changes by AI apps per person per hour.
- Projects and tasks are documents in the shared index.

**Alternatives.** Keep Notion and let AI apps write there: per-person
tokens, no shared history or undo, and the Hub's people and permissions do
not apply. Drafts of bulk changes that a person approves: safer for large
plans, but a second workflow (a draft store, a review page) before the
basics exist; the cap keeps a runaway app small, and undo fixes the rest.

**Consequences.** The "What goes where" of the modular monolith is amended:
project management belongs in the Hub. Each person's Notion tasks still
show on the overview while organisations move over; import from Notion,
notifications, boards and templates are follow-ups. Other modules can add
tools for AI apps the same way.

### 2026-12-11: The Handbook becomes a module; the Library stays separate

**Context.** The Handbook (spaces of Markdown pages with history, change
sets and edit locks) and the Library (a shared library of external reading
with AI-drafted source notes) are separate apps with their own sign-in,
tokens, search and servers. The Hub is to hold the organisation's knowledge
and, in the long term, replace Notion's wiki pages. Moving apps in raises
two worries: the Hub gets slow (large editors in the browser, heavy work in
the web process), and risky work (reading untrusted files from outside)
runs next to all of the Hub's data. Technical teams keep their
documentation in git repositories, where they and their AI tools work with
pull requests; that content should still be found and read in the Hub.
Some content is only for some teams, but the shared index holds only what
every member may read.

**Decision.** The Handbook becomes a module of the Hub (`handbook`); the
Library stays a separate app.

- **Ported, not rebuilt.** The Handbook keeps its spaces, pages, revisions,
  change sets, edit locks with three-way merge, editor and export. Its own
  sign-in, OAuth server, personal tokens, administration and search are
  dropped for the Hub's: AI apps connect over OAuth only, and its tools join
  the Hub's MCP server as module tools.
- **One editor at a time.** No live co-editing: a lock, automatic merging of
  overlapping saves, and AI apps write only into change sets that an editor
  of the space merges. The editors load only when someone edits, so the rest
  of the Hub stays as fast as before.
- **Spaces and access.** One space per team (owned by the team's lead), plus
  a few spaces for everyone. Access is set per space: everyone, or chosen
  teams. Drafts stay with the space's editors.
- **Git knowledge bases.** A git repository can be a read-only space: the
  Hub shows its Markdown pages (tree, links between pages, images, a link
  to edit at the source) and keeps them in search. One GitHub App with
  read-only access to chosen repositories updates a space on every push to
  its default branch, and checks all of them every night. A page's own
  visibility field is respected. The IT knowledge base becomes such a space;
  the `itkb` module and its webhook are then removed.
- **Search with access.** Each document in the shared index carries who may
  read it (everyone, or teams), and every search filters by it, also by
  meaning. AI apps read what their person may read. Service tokens read what
  every member may read; an admin can add teams to a token, with a warning
  that the bot may repeat what it reads wherever it answers.
- **Notion's pages move in area by area.** An AI app writes them into a
  change set, the space's owner reviews and merges it. Notion's databases go
  to Projects or another home, not into the Handbook.
- **The Library stays separate.** Reading files from outside (PDF, Word, web
  pages, email) is heavy and risky for the rest, the condition under which
  a module moves out, and the Library is not in use yet. It is tried as it
  is first. When teams use it, its webhook (published notes for everyone or
  for a team) feeds the shared index through a hook, with the same access
  per document. A team's note carries the team's group ID only when the
  Library takes its teams from the identity provider; a team's note without
  one stays out of the index.

**Alternatives.** Live co-editing like Notion: a sync server and a much
larger editor, and harder to keep Markdown history and AI change sets. Access
per page: flexible, but pages get shared or hidden by accident. Only shared
content in search: simpler, but team spaces and their AI apps could not find
their own pages. Polling repositories with a key each: works with any git
host, but needs a key per repository and lags behind pushes. Moving the
Library in with its file reading in a locked-down helper: possible later,
once it is used.

**Consequences.** The shared index, search, the knowledge API and the MCP
server learn access per document before the Handbook's team spaces arrive;
"Shared index" and "Service token" above change with it. Uploads of the
Handbook need file storage in the Hub. The Handbook's own repository and
installations retire once the module is live; the Library keeps its own
server, sign-in and updates for now.

### 2026-12-11: Search by meaning keeps its vectors in PostgreSQL

**Context.** Search by meaning came from Connector with Qdrant, a second
database next to PostgreSQL, chosen there because many more sources were
planned. The Hub is becoming the organisation's main connection for AI apps,
with more and more sources, and documents only some teams may read. Each
document's readers would have to be copied into Qdrant and kept in step;
a copy that falls behind shows a document to people who may no longer read
it. The Hub is one app with one database, and other organisations run it
themselves. At a small organisation's size (up to a few million passages)
both databases find the same results.

**Decision.** The vectors live in the Hub's PostgreSQL, with pgvector, in a
table next to the documents (`knowledge_passages`); Qdrant is gone.

- A search by meaning is one SQL query that joins the documents and
  applies the same filter as search by words: who may read a document is
  decided in one place.
- A document's vectors change in the transaction that marks it done, and a
  removed document takes them along: nothing to keep in step.
- Search by meaning stays optional. The worker adds pgvector and makes the
  table when it is on; a database without pgvector searches by words, as
  before without Qdrant. `compose.postgres.yaml` runs PostgreSQL with
  pgvector.
- Vectors are half precision (`halfvec`, about 2 KB a passage with 1,024
  dimensions) with an HNSW index; models up to 4,000 dimensions.

**Alternatives.** Keep Qdrant: better for tens of millions of passages and
memory-saving compression, but a second service to run, and readers copied
into it for every source. Exact search without an index: simpler, but slow
beyond some tens of thousands of passages.

**Consequences.** Search by meaning needs pgvector 0.8 or later in the
database (most managed services have it). The nightly database dump holds
the vectors too. Installations with Qdrant switch their database image to
pgvector's and drop Qdrant; the worker embeds every document again. Data
from tools that belongs to one person (email, chat) is better read from the
tool as that person when needed than copied into the index.
