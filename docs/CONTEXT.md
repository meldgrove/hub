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
Logbook, Meetings and the Handbook.

**Enabled**: the admin's switch for a module (Administration → Modules).
New modules start enabled.

**Active**: enabled, and every module it **needs** is active too. Only an
active module shows, answers its API and runs its jobs. A module that is
not active keeps its data.

**Needs** (`MODULE_REQUIRES`): a module that only works with another one.
All current modules can run independently.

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

**Service token**: what a bot sends with each request (`hub_svc_…`); a
superadmin creates it, it acts for no one and reads what every member may read,
and what the teams a superadmin added to it read.
_Avoid_: API key, admin token.

**AI activity**: the log of what AI apps and bots asked (searches, opened
documents, people looked up), never what they got. _Avoid_: audit log (that
records admins' changes), usage, tracking.

**IT knowledge base**: the IT team's Markdown pages in a GitHub
repository, in the Hub a space from GitHub named `itkb` for bots
([IT knowledge base](it-knowledge-base.md)). _Avoid_: knowledge base alone
(too close to the shared index).

**Module tools** (`mcp` in a `ServerModule`): the tools a module adds to the
MCP server while it is active, such as `get_meeting_log` for Meetings.

**My tasks** gathers Logbook requests, Handbook reviews and optional
Notion tasks for the signed-in person (`tasks` in a `WebModule`).

**Appearance** under My settings lets you choose Light, Dark or Device
setting. Pulling the cord in the lake illustration switches between light
and dark. The choice stays in this browser.

**[Calm mode](connected-accounts.md#calm-mode)** folds away the sidebar
and secondary details across Hub. Overview and My tasks keep overdue
work, today's deadlines and the next timed meeting in view. The mode and
its optional timer survive reloads in this tab. The optional private
reminder clears on reload.

### Meetings

**Meeting log**: notes, a transcript and decisions from one meeting.
One per meeting of the calendar (by its calendar ID
and start), or written with **New log**. _Avoid_: minutes, protocol,
meeting notes (the notes are one part of it).

**Written**: a log with notes, a transcript or a decision. Until then the
meeting still waits to be logged. **Don't log** closes a one-off meeting
for everyone. **Dismiss for me** hides one reminder for a recurring meeting
from the person's overview. The date can still be logged.

**Decision** (of a meeting): one sentence in its log. Only the important
ones go to the Logbook as well (**Add to Logbook**). _Avoid_: Logbook
decision (that is an entry).

**Transcript**: what was said in a meeting, word for word, as plain text in
its log. The notes and decisions are what came out of
it. _Avoid_: recording, protocol.

**Draft**: notes an AI app wrote for a log; the meeting's people add it to
the notes or dismiss it.

**Series**: the meetings of one recurring calendar event. A log shows the
series' previous log. Each person chooses which series to get reminders for.

**Internal**: someone of the organisation, by the email domains an admin
set (or the Hub's people's). Everyone else is **external**.

### People and access

**Person**: someone the sign-in or the directory sync knows (`users`). With
a current role, they have access. _Avoid_: user, for people in the domain.

**Role**: member, admin or superadmin, assigned by provider groups or
explicitly in local mode. Only superadmins manage integrations, updates,
directory sync and audit logs.

**Standing**: whether a person has access now: `current`, `old` (assigned,
but the last check is too long ago; nobody gets in with it) or none.
_Avoid_: fresh, status.

**Team**: a subgroup at the identity provider or a local team in local mode.

### The day

**Connection** (connected account): a person's own Google or Notion
account, which the Hub reads only for that person. The Connections module
holds them.

**Day**: the person's meetings, important emails and Notion tasks, read
from their connections when they look. The Meetings card shows ongoing,
upcoming and all-day events.

**Agenda**: what waits for a person across the Hub, each with its day:
steps of the Logbook's consent process, Handbook change sets to review,
Notion tasks with a due date, important emails and unanswered invitations.
Each module offers
its part, an **agenda source** (`agenda` in its `ServerModule` and
`WebModule`). _Avoid_: to-dos, inbox, notifications.

**Needs you today**: the overview's list of the agenda for today: what is
overdue or due today, and what waits without a date. A person's other open
tasks are on My tasks.

**Coming up**: the overview's agenda for the next 7 days, by day: the
person's tasks and steps on the day they are due, and unanswered invitations.

**Meeting prep** ("Prepared for you"): what the Hub has ready for a meeting
with others: who is coming (Hub people with their teams, everyone else by
domain), and decisions
and Handbook pages that clearly belong to it. Read when the person looks;
nothing of the event is kept. _Avoid_: briefing (that is the morning
brief).

**Important email**: an unread email from the last day in the person's
Gmail inbox. Each conversation appears once. AI picks it and gives a
reason if the person includes Gmail in the morning brief. Otherwise
Gmail’s important marker decides. **Dismiss** hides the conversation in
Hub through the message shown. A new reply can qualify again.

**Morning brief**: a short summary of the day by the installation's AI
model, at each person’s time, from their choice of Calendar, Gmail, Notion,
Logbook and Handbook. They choose separately whether AI can read Gmail previews.
On Overview, ended meetings, and emails and tasks that leave **Needs you
today**, drop out of the brief along with its original summary.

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

**Revision**: one saved version of a page. Readers see the **published** ones,
which they could read as the page at some time; those of a draft, or of a page
below one, stay with the space's editors. _Avoid_: version (in code).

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
