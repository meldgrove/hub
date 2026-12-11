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
Logbook and the IT knowledge base.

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
modules offer for search. Everything in it is visible to every member.
_Avoid_: index (that is a module's `index.ts`), knowledge base.

**Document**: one thing in the shared index, e.g. a Logbook entry. Its ID
is `<source>:<key>`. A document from outside the Hub (an IT knowledge base
page) opens its original. _Avoid_: item, record, hit (a hit is a search
result).

**Source**: a module that offers documents (`knowledge` in its
`ServerModule`).

**By meaning**: search with vectors (Qdrant and an embedding model) that
finds documents without their words. _Avoid_: AI search.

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
admin creates it, it acts for no one and reads what every member may read.
_Avoid_: API key, admin token.

**AI activity**: the log of what AI apps and bots asked (searches, opened
documents, people looked up), never what they got. _Avoid_: audit log (that
records admins' changes), usage, tracking.

**IT knowledge base**: a site of Markdown pages that sends them to the Hub
(the `itkb` module). The Hub keeps only the pages every member may read.
_Avoid_: knowledge base alone (too close to the shared index).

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
