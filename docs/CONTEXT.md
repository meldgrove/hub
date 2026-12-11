# Context

## Domain language

### The Hub and its modules

**Hub**: one self-hosted app for a small organisation. _Avoid_: portal, intranet, platform.

**Module**: a part of the Hub with its own folder on the server and in the
web app (`modules/<id>/`). It owns its API paths, tables, scheduled jobs,
pages, sidebar entries and cards. _Avoid_: service, app, plugin, feature
(for the unit of code).

**Core**: the modules that are always on: the overview, people and teams,
My settings, the administration, the AI model, sign-in.

**Module that can be turned off**: one listed in `MODULES`
(`packages/shared/src/api/modules.ts`): Connections, the morning brief, the
Logbook, Projects and the Handbook.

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
`/api/v1/hooks/<module id>` (the Handbook's GitHub webhook). It checks
its caller itself (a signature), since there is no session. _Avoid_:
callback (that is a sign-in's return), integration.

**Overview card**: what a module adds to the overview: next to the
greeting (`header`), first under Today (`top`, the brief) or after it
(`today`, the meetings). **Settings card**: what a module adds to My
settings.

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
is `<source>:<key>`. _Avoid_: item, record, hit (a hit is a search
result).

**Source**: a module that offers documents (`knowledge` in its
`ServerModule`).

**Collection**: a name a document has besides its source, which bots ask
for like a source (`sources`) and see as the result's source: a Handbook
space's **name for bots**, such as `itkb`. Never a module's ID. _Avoid_:
category, tag.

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

**IT knowledge base**: the IT team's Markdown pages in a GitHub
repository, in the Hub a space from GitHub named `itkb` for bots
([IT knowledge base](it-knowledge-base.md)). _Avoid_: knowledge base alone
(too close to the shared index).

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

**Inbox**: tasks without a project. Only a task's assignee and the person
who created it see it, admins included; moved into a project, everyone
does. _Avoid_: personal tasks, private tasks.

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
(`tasks` in a `WebModule`): open tasks (in projects and the inbox) and
Logbook proposals.

### Meetings

**Meeting log**: what came out of one meeting, shared by its people: notes,
decisions and tasks. One per meeting of the calendar (by its calendar ID
and start), or written with **New log**. _Avoid_: minutes, protocol,
meeting notes (the notes are one part of it).

**Written**: a log with notes, a transcript, a decision or a task. Until then the
meeting still waits to be logged. **Don't log**: someone of the meeting
says it needs no log; nobody is asked again.

**Decision** (of a meeting): one sentence in its log. Only the important
ones go to the Logbook as well (**Add to Logbook**). _Avoid_: Logbook
decision (that is an entry).

**Transcript**: what was said in a meeting, word for word, as plain text in
its log. Raw material: the notes, decisions and tasks are what came out of
it. _Avoid_: recording, protocol.

**Draft**: notes an AI app wrote for a log; the meeting's people add it to
the notes or dismiss it.

**Series**: the meetings of one recurring calendar event. A log shows the
series' previous log and its open tasks.

**Internal**: someone of the organisation, by the email domains an admin
set (or the Hub's people's). Everyone else is **external**.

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

**Day**: the person's meetings, important emails and Notion tasks, read
from their connections when they look; nothing of it is stored.

**Agenda**: what waits for a person across the Hub, each with its day:
steps of the Logbook's consent process, Handbook change sets to review,
tasks with a due date (Projects, Notion), important emails, meetings that
need the person, and what others owe them. Each module offers
its part, an **agenda source** (`agenda` in its `ServerModule` and
`WebModule`). _Avoid_: to-dos, inbox, notifications.

**Needs you today**: the overview's list of the agenda for today: what is
overdue or due today, and what waits without a date. A person's other open
tasks are on My tasks.

**Coming up**: the overview's agenda for the next 7 days, by day: the
person's tasks and steps on the day they are due, meetings that need them
(invitations they have not answered, open tasks between them and someone
invited), and what they wait for.

**Meeting prep** ("Prepared for you"): what the Hub has ready for a meeting
with others: who is coming (Hub people with their teams, everyone else by
domain), open Projects tasks between the person and them, and decisions
and Handbook pages that clearly belong to it. Read when the person looks;
nothing of the event is kept. _Avoid_: briefing (that is the morning
brief).

**Waiting for**: a Projects task the person created for someone else,
open and with a due date; it shows under Coming up on its day, overdue
ones first. _Avoid_: delegated.

**Important email**: an unread email of the last day that matters to the
person: picked by the AI model, with a reason, for people who use the
morning brief; otherwise marked important by Gmail.

**Morning brief**: a short summary of the day by the installation's AI
model, at each person's time, from the day, what needs the person today
(the agenda) and new decisions from the Logbook while it is active.

**AI model**: the one model an installation sets up for every module that
writes with AI.

### Logbook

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

**Space from GitHub**: a read-only space whose pages are the Markdown files
of a GitHub repository's default branch, chosen by its **filters** (include
and exclude rules on the frontmatter). A **sync** brings it up to the
repository's latest commit. _Avoid_: mirror, import (for the whole), git
space (in text).

**Name for bots**: a space's collection in the shared index (`itkb`),
chosen by admins: bots ask for its pages by it. _Avoid_: alias, slug (that
is the short name for the address).
