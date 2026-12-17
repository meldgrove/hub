# Handbook

The organisation's written knowledge: how things work, policies, guides and
references, as pages in spaces. Pages are Markdown files with properties;
editors change them, everyone else suggests changes, and AI apps write
only suggestions for people to review ([AI apps](agents.md)). The Handbook
is a module admins can turn off ([Modules](modules.md)).

**Handbook** in the sidebar (G then H) lists the spaces you read, the
change sets waiting for you and the latest changes.

## Spaces and pages

A **space** is one part of the Handbook, usually a team's or one for
everyone (IT, People, Finance). A **page** is one Markdown file with
frontmatter. Pages form a tree: a page can have pages below it, and its
address follows the tree, e.g. `/handbook/it/onboarding/laptop`. Old
addresses keep working after a page moves; links from before the Handbook
moved into the Hub (`/s/it/onboarding/laptop`) still find their page.

Every page has a `title`. Built-in properties: `description`, `type`,
`status`, `tags`, `owner` (an email address), `reviewed` (a date),
`replaced_by` (a page path) and `search_terms` (other words people search
for, e.g. in another language). A space adds its own **properties** (text,
list, number, yes/no, date, one choice, several choices, URL, person),
optionally required, and **page types**: a template for new pages and the
properties they need. Every space starts with four page types: Overview,
How-to, Policy (needs an owner and the date it was last reviewed) and
Reference. A change to properties or page types that would make existing
pages invalid is refused with the pages named.

**Status:** `draft` pages, and every page below a draft, are only for the
space's owners and editors until the draft is published (`active`). The
same goes for a change set that suggests a draft: only they see it, and
only they (and their AI apps) can suggest one. Once such a change is taken
out, others see the change set again, but not its history about the draft.
Publishing a page shows readers the page as it is now, not how it came
about: versions saved while it was a draft, or below one, stay with the
owners and editors, in the history and in merged change sets. Only versions
of an active page below a draft that are older than this rule are visible:
the Hub did not record the draft above them.
`deprecated` pages show a notice, with `replaced_by` pointing to the newer
page.

Markdown with GitHub's additions: headings, lists, task lists, tables,
links, code, and callouts (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`,
`CAUTION`). HTML is shown as text, never run. A page has at most 500,000
characters; saving refuses Markdown that would take too long to show (lists
or quotes nested more than 16 levels deep, very long paragraphs) and names
the line.

## Reading

- A space's page lists its pages as a tree, its recent changes and, for
  its owners and editors, the suggested changes waiting.
- A page reads like an article: its type, title and description, who owns
  it and when it was last reviewed, then the text. On wide screens its
  sections are listed beside the text. After the text come its tags, its
  other properties, the pages below it, and the pages that link to it
  ("Linked from").
- The bar above the text has **Edit** or **Suggest an edit**, **History**
  (every version, for readers without those saved as a draft, who changed it
  and how; **Restore this version** brings an old text back as a new
  version), **Copy link**, **Download the Markdown file** and a menu with
  more (new page below, move or rename, delete).
- **Tags** group pages across spaces; each tag lists its pages.
- The Hub's search (⌘K or Ctrl+K, or `/`) finds pages with everything
  else.

## Writing

Owners and editors use **Edit** on a page, or **New page** in a space. The
editor fills the window and looks like the page: you edit the title, the
description and the text where they appear.

- **Rich text** is the default. Select text for a toolbar (bold, italic,
  strikethrough, code, link, headings, quote). Type `/` at the start of a
  line, or click **+** beside an empty line, to insert headings, lists,
  task lists, quotes, callouts, tables, code blocks, dividers, images and
  files, or links to pages. Markdown shortcuts work too: `## ` starts a
  heading, `- ` a list, `**bold**` makes bold text, and `> ` then
  `[!TIP] ` a callout. Ctrl+K (⌘K) adds a link: paste an address or type
  to find a page.
- **Markdown** in the top bar shows the whole file, frontmatter and text,
  as Markdown. Switch back and forth at any time; the editor remembers your
  choice. Parts that rich text cannot show (HTML, footnotes, reference
  links) appear in rich text as a **Markdown** box you edit as text.
- **Page settings** (the sliders button) holds the other properties: page
  type, status, tags, owner, last reviewed, search terms and the space's
  own properties.
- **Save** asks for an optional note about the change, shown in the
  history; Ctrl+S (⌘S) saves at once. Everything you did not change stays
  exactly as it was written, in rich text too: editing one paragraph never
  rewrites the rest of the file, so history, diffs and AI apps see only
  your change.
- **New pages:** choose where the page goes (above the title), give it a
  title (its address follows the title; **Change** edits it), and pick a
  page type to start from.
- **Links to other pages** are ordinary Markdown links: `[VPN](vpn)` links
  to a page next to this one, `[AI policy](../policies/ai)` one level up,
  `[Leave](/handbook/hr/leave)` to another space. In rich text, the link
  button and **Link to a page** in the `/` menu find pages for you.
- **Images and files:** paste or drop them into the text, or choose
  **Image or file** in the `/` menu.
- **Delete** moves a page and the pages below it to the space's **trash**
  (in the space's menu); owners and editors restore them from there.

## Who may do what

- **Admins** create spaces, choose who reads them, choose their **owners**
  (e.g. a team's lead) and archive them. They read and edit pages like
  everyone else: as readers, or as owners or editors of the space.
- A space is for **everyone** with access to the Hub, or for **chosen
  teams**: their people read it, and so do its owners and editors. For
  everyone else the space does not exist: it is not listed, its pages answer
  "not found" and search leaves them out.
- **Owners** choose the space's **editors** and set up its properties and
  page types. Only admins add or remove owners.
- **Editors** (owners too) change pages directly, see drafts and the trash,
  and review, merge and revert change sets.
- **Readers** read the space's pages and suggest changes as change sets.
- An **archived** space can only be read, and so can a space from GitHub
  ([Spaces from GitHub](#spaces-from-github)).

Owners and editors are people with access to the Hub; teams come from the
identity provider ([Identity and access](identity-and-access.md)).

## Change sets

A **change set** collects suggested changes to pages of one space: new
pages, edits, moves and deletions. Nobody sees them on the pages until an
editor merges them. Readers and AI apps always suggest through change sets;
editors use them for larger work too. **Change sets** on the Handbook's
page lists them.

1. Readers use **Suggest an edit** on a page (or **Suggest a new page** in
   a space). Saving asks for a title and why, and **Send for review** opens
   the change set; add more pages with **Add a page** or **Edit** on its
   pages.
2. **Submit for review** (for a change set an AI app or an editor started,
   or one that came back with requested changes) asks the space's owners
   and editors to look at it. Change sets waiting for review show on their
   **My tasks** and the Handbook's page; there are no emails.
3. Editors see each page's changes as a diff, the **checks** (errors block
   merging, e.g. a missing parent page; warnings, e.g. a link to a page that
   would not exist) and the comments. They comment, request changes, or
   **merge**.
4. **Merge** publishes every page of the change set at once. If a page
   changed live in the meantime, both changes are combined; if they overlap,
   **Update from live** brings the current version in with the overlapping
   lines marked, to resolve before merging. It publishes only the changes
   the editor has seen: if someone else changed a page since the editor
   opened the change set, it names these pages and asks for another look
   before it can be merged.
5. **Revert** on a merged change set undoes all its pages at once, as a new
   change set.

**Close** shelves a change set; **Reopen** brings it back. Nothing is lost:
every version stays in the page's history, deleted pages go to the space's
trash, closed change sets stay readable.

## Editing together

Only one person edits a page at a time. The editor holds a **lock** while
someone types, and others see who has the page open. Editors can take it
over. After 30 minutes without typing the lock ends. Each person's saved
draft stays available.

The editor saves a draft every five seconds while the text has changed.
Before publishing or discarding it waits up to five seconds for an ongoing
draft save to finish. If it takes longer, try again. A failed draft save
shows a warning and the editor retries. Drafts and published edits each
have a 512 KiB request limit, including JSON formatting and UTF-8 encoding.
If an edit is too large, copy the text before shortening it or splitting it
across pages. Wait for **Draft saved** before closing a tab. A final save on
close can send at most 64 KiB.

If the page changed while someone edited it, saving combines both changes.
If both changed the same words, the editor marks the lines to resolve.

```
<<<<<<< yours
your lines
=======
the current lines
>>>>>>> current
```

A change set has no lock and no drafts: several people can edit the same
page in it. The later save combines both changes in the same way. If someone
deleted the page in the change set meanwhile, the editor says so, and saving
again brings the page back.

## Setting up a space

Admins create spaces under **Administration → Handbook spaces**: a name,
the short name for the address, who reads it (everyone, or chosen teams),
its owners and a **template**, what the space starts with (or a GitHub
repository instead: [Spaces from GitHub](#spaces-from-github)). Every template
has the four default page types; the others add their own page types,
properties and top-level pages for the main sections:

| Template    | Adds page types          | Adds properties                           | Starts with pages                                                            |
| ----------- | ------------------------ | ----------------------------------------- | ---------------------------------------------------------------------------- |
| Blank       |                          |                                           |                                                                              |
| Team        | Decision                 |                                           | How we work, Decisions, Joining the team                                     |
| IT          | Tool, Troubleshooting    | Systems, Audience                         | Software, How-to guides, Onboarding and offboarding, Help, Policies, IT team |
| People      | Benefit                  | Applies to, In effect since               | Joining and leaving, Time off, Pay and benefits, Working here, Policies      |
| Finance     |                          | Applies to, In effect since, Form or tool | Expenses and travel, Purchases and invoices, Budgets, Policies               |
| Engineering | Runbook, Decision        | Systems, Repository                       | Architecture, Development, Runbooks, Decisions                               |
| Product     | Spec, Research, Decision | Stage                                     | Strategy, Specs, Research, Decisions                                         |

The same key means the same thing in every space: `type: policy` or a
`systems` property, for example. Everything a template brings belongs to
the space afterwards; owners change it like anything else. The same page
changes a space's access and owners later, gives it a name for bots
([Search](#search)), and archives it.

In the space's **Settings** (owners):

- **Who reads this space**: shown; admins change it.
- **Owners and editors**: choose people with access to the Hub. Only
  admins add or remove owners.
- **Properties**: custom fields of the space's pages, with a type,
  optionally required.
- **Page types**: a label, a key, what pages of the type are for, a
  template for new pages and required properties: the space's own or the
  built-in description, tags, owner, last reviewed and search terms.
- **Add from a template**: adds a template's page types and properties
  that the space doesn't have yet. What the space has stays as it is; pages
  come only with new spaces.

A space from GitHub shows its repository, folder, filters and last sync
there instead of properties, page types and templates.

## Images and files

Images and attachments are uploaded into a space (at most `MAX_UPLOAD_MB`,
20 MB by default) and linked from pages as
`/api/v1/handbook/files/<id>/<name>`. They are for the readers of the space
and open in the browser (images) or download (everything else). The server
keeps them on a volume (`FILES_DIR`, [Configuration](configuration.md));
back it up with the database ([Deployment](deployment.md#backups)). Uploads
that no saved page, change set or comment uses are removed after a day.

## Export

A space's **export** (**Download as Markdown files** in the space's menu) is
a zip of its Markdown files (pages below others in
folders named like them), `_space.yaml` with its settings and the order of
its pages, and the images and attachments its pages use, in
`files/<id>/<name>` (links to them point there). Drafts only for editors.
A space from GitHub has the images its pages show from the repository in
`files/github/<path>`, so they show also outside the Hub; an image GitHub
does not send, or one larger than `MAX_UPLOAD_MB`, is left out.

## Spaces from GitHub

A space can come from a GitHub repository, for documentation that a team
keeps next to its code. The Hub shows the Markdown files of the
repository's default branch as pages and keeps them in search; people change
them in the repository (with pull requests, in their editor, with their AI
tools), and the Hub follows within a minute of each push.

**Creating one.** As a superadmin, in **Administration → Handbook spaces**, **New space**,
choose **A GitHub repository** under "Where the pages come from": the
repository (`owner/name`), a folder (empty for the whole repository) and
the filters, rows of a frontmatter key and its values separated by commas
(at most 20 rules to include and 20 to exclude). Access and owners work as
for every space. The list shows each space's repository, its last sync and
commit, or why the last sync failed; **Sync now** asks for a sync, and
**Repository** changes the repository, folder and filters.

**What readers see.** The space and each of its pages say "This space
comes from GitHub: owner/name. Change its pages there.", with a link to the
repository on GitHub (or GitHub Enterprise Server) and the last sync. There
is no **Edit**, **Suggest an edit**, **New page**, move, delete or restore:
the history shows each change as made by GitHub, with its commit. Each
page that comes from a file links to it on the default branch (**Open the
file on GitHub**, next to History), for readers who may open the
repository there. Owners and admins also see a failed sync and the files
that could not be pages, and **Sync now**, on the space and in its
**Settings**.

**Which files.** The Markdown files (`.md`, `.markdown`) below the space's
**directory** (the whole repository when it is empty); hidden files and
folders (`.github/`) stay out. A folder's `README.md` or `index.md` is its
folder's page, and the top one is the space's start page (`home`); a
folder without one gets a page with its name. Paths follow the file names
(`Getting Started.md` becomes `getting-started`).

**Filters.** Rules on the frontmatter choose the files: a file is a page
when it matches one **include** rule (or there are none) and no **exclude**
rule. A rule names a key (a dotted path for nested keys) and values; it
matches when the value there, or an item of a list there, is one of them,
compared as text. The IT knowledge base marks its pages with `visibility`,
`allowed_groups` and `agent.can_answer`; a space for all staff takes the
public pages and those for staff, without the pages not meant for answers:

```json
{
  "repository": "example/it-knowledge-base",
  "directory": "docs",
  "include": [
    { "key": "visibility", "values": ["public"] },
    { "key": "allowed_groups", "values": ["/staff"] }
  ],
  "exclude": [{ "key": "agent.can_answer", "values": ["false"] }]
}
```

The rules decide which files are pages, never who reads one: everyone who
reads the space reads all its pages. Pages only for some teams go into
another space for those teams, with its own rules. To move an IT knowledge
base that sent its pages to the Hub's former webhook, see
[IT knowledge base](it-knowledge-base.md).

**Pages.** The title is the frontmatter's `title`, else the first `# `
heading, else the file name. The built-in properties stay when their values
are valid (an unknown `status` counts as active); everything else in the
frontmatter only counts for the filters. The text stays as it is.

**Links and images.** Relative links to files that are pages lead to those
pages (`../network/vpn.md#setup` becomes `/handbook/it/network/vpn#setup`).
Links to other files of the repository open them on GitHub. Images (PNG,
JPEG, GIF, WebP and SVG) load through the Hub, which reads them from the
repository with the GitHub App, so everyone who reads the page sees them,
also from a private repository; the Hub serves only images that pages the
person may read show, never other files of the repository. Other images
load from GitHub. Links with an address (`https://…`, `/…`) stay as they
are.

**Read-only.** Nobody changes the pages in the Hub: no editing, change
sets or uploads, by people or AI apps; the Hub answers "This space comes
from GitHub; change its pages there". The space's name, description,
access and people change as in other spaces; it has no properties or page
types of its own. Only superadmins change its repository, directory and rules
(the next sync then reads everything again).

**Keeping up.** A push to the default branch asks for a sync, and the
worker runs it within a minute; the space's owners and admins can ask for
one too (**Sync now**).
Every space is also checked once a day, so a lost delivery delays a change
by a day at most. A sync downloads only the files that changed; the same
commit again changes nothing. Each change is a revision by GitHub
(`Commit 1a2b3c4`); pages whose file is gone go to the space's trash. Files
that cannot be pages (frontmatter that is not YAML, too long, two files with
the same page path) are listed for the owners with the reason in their
language, and the rest syncs. When a sync fails, the pages stay as they were and the owners see
why in their language, e.g. "The GitHub App has no access to
example/it-knowledge-base" ("Die GitHub-App hat keinen Zugriff auf …"); the
next push or the daily check tries again.

### Set up

1. Create a GitHub App for the organisation (**Settings → Developer
   settings → GitHub Apps → New GitHub App**): homepage `<APP_URL>`, webhook
   URL `<APP_URL>/api/v1/hooks/handbook/github` with a secret of at least 32
   characters (`openssl rand -hex 32`), repository permissions **Contents:
   Read-only** and **Metadata: Read-only**, event **Push**, installable
   only on this account.
2. Note its App ID and generate a private key.
3. Install the app on the organisation, for the repositories the Hub may
   read.
4. Set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_WEBHOOK_SECRET`
   (`GITHUB_API_URL` for GitHub Enterprise Server) and restart
   ([Configuration](configuration.md#handbook)).
5. A superadmin creates the space in **Administration → Handbook spaces**
   ([Creating one](#spaces-from-github)). The first sync runs within a
   minute. Through the API: `POST /api/v1/handbook/spaces` with `git`, and
   `PUT /api/v1/handbook/spaces/<space>/git` to change it later.

The webhook checks the signature (`X-Hub-Signature-256`) and answers 401
without a valid one, 200 for pings and pushes to a default branch, and 202
for other events and branches. Without `GITHUB_WEBHOOK_SECRET` it answers
503 (the daily check still runs); while the module is off, 404.

## Search

Pages are documents in the Hub's search (source `handbook`), for the
people who read their space: pages of spaces for everyone for every member
and the bots, pages of team spaces for those teams and the space's owners
and editors, drafts (and the pages below them) only for owners and editors.
Pages in the trash leave search. When a space's access, its people, its
name for bots or a page's status changes, the worker updates the pages
within a minute.

**Name for bots.** Admins can give a space a name for bots
(**Administration → Handbook spaces → Name for bots**, or
`PUT /api/v1/handbook/spaces/<space>/collection` with
`{ "collection": "itkb" }`, `null` to remove it): lowercase letters, digits
and dashes, starting with a letter, and not the ID of a module. Bots that
ask the knowledge API for this name (`"sources": ["itkb"]`,
[Bots](agents.md#bots)) get the space's pages they may read, and each
result's `source` is the name instead of `handbook`; `"sources":
["handbook"]` still finds them too. Several spaces can share a name: the
IT knowledge base for everyone and its pages only for IT, for example
([IT knowledge base](it-knowledge-base.md)). Any space can have one, also
one whose pages are written in the Hub. The audit log records each change.

## AI apps

A person's connected AI app works with the Handbook as that person: it reads
the spaces they read and suggests changes in change sets; it never edits
live pages, merges, reviews or changes a space
([AI apps](agents.md#tools)). The Hub's `search` and `fetch` find pages
too. `list_spaces` and `get_space_schema` say when a space comes from
GitHub and is read-only.

| Tool                                 | Does                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `list_spaces`, `list_pages`          | Spaces, and a space's pages with path, title, type, tags and status.                           |
| `get_space_schema`                   | The space's properties, allowed values, page types and templates, and the built-in properties. |
| `read_page`                          | A page's whole Markdown file and revision, live or as a change set proposes it.                |
| `page_history`, `read_revision`      | Who changed a page when (newest first; `offset` for older), and older versions.                |
| `list_change_sets`, `get_change_set` | Change sets with their status, pages, checks, diffs and comments.                              |
| `start_change_set`                   | Opens a change set in a space (title, description); returns its number.                        |
| `create_page`, `write_page`          | A new page, or a whole new file for a page, in a change set.                                   |
| `edit_page`                          | Replaces exact text (`old_text` → `new_text`) in a page, in a change set.                      |
| `move_page`, `delete_page`           | Moves or deletes a page, in a change set.                                                      |
| `undo_page_change`                   | Takes a page's change out of a change set.                                                     |
| `comment_on_change_set`              | Answers a reviewer.                                                                            |
| `submit_change_set`                  | Asks the space's editors for a review.                                                         |

Pages are named `<space>/<path>`, e.g. `it/onboarding/laptop`; the tools
also take a page's address or ID. Each change set names the app that wrote
it, and Administration → AI activity lists every call.

`read_page` with a change set also returns the page's `version` there. An app
passes it to `write_page`, which then fails when someone else changed the page
in the change set meanwhile. Without it, the new file replaces what is there.

To bring existing documents in, give them to an AI app and let it create
the pages in a change set (`get_space_schema`, then `create_page`); an
editor reviews and merges it.

## Moving pages in from Notion

A page of Notion, with the pages below it, moves into a space as one
change set: the space's owners and editors review it and merge it like any
other ([Change sets](#change-sets)). Nothing changes in Notion.

1. In Notion, open the page, **⋯ → Export**: format **Markdown & CSV**,
   include **Everything**, **Include subpages** and **Create folders for
   subpages** on. Notion sends a zip (large exports by email).
2. An admin creates the space, if it does not exist yet
   ([Setting up a space](#setting-up-a-space)); start with **Blank**, so
   the space has only the imported pages.
3. Someone with access to the server imports the zip as a person who may
   suggest changes in the space, usually one of its owners. `--dry-run`
   first lists the pages and what does not carry over, and changes nothing:

   ```sh
   docker compose exec -T web node apps/server/dist/cli.mjs handbook import-notion - \
     --space finance --as owner@example.org --dry-run < notion-export.zip
   ```

   Without `--dry-run`, it prints the change set's address. It is by that
   person "via Notion import" and waits for review. The space must not have
   pages at the paths the import needs.

4. An owner or editor reviews the change set, adds or corrects what is
   missing, and merges it.

What the import does:

- **Pages and tree:** every page becomes a page, the pages below it pages
  below it. The page you exported becomes `home`, and its subpages become
  the space's top-level pages (the space stands for the page). Addresses
  follow the titles; pages of one level are in alphabetical order.
- **Text:** headings, lists, task lists, tables, code, quotes and links as
  Notion writes them in Markdown; its callouts become callouts (`TIP` for
  💡, `WARNING` for ⚠️, otherwise `NOTE`); line breaks in table cells
  become spaces.
- **Links** to pages and databases of the export lead to their pages in
  the Hub, also links with a Notion address. Links to Notion pages outside
  the export stay as they are.
- **Images and attachments** the pages link to become uploads of the space
  (at most `MAX_UPLOAD_MB` each).
- **Databases** become a page with their rows as a table (every row, not
  only those of Notion's view); each row's page is below it, its
  properties as a table above its text.
- **Not carried over:** comments, page icons and covers, colours,
  Notion's permissions and history, and database properties as Handbook
  properties (they stay text). The change set's description lists the
  files left out, the links that stay Notion addresses, and the pages with
  HTML, which the Handbook shows as text.

Notion's export varies with the content: read the dry run and the change
set before merging.

The space's own access decides who reads the pages, not Notion's
permissions: check them before the import.

## When the module is off

The Handbook disappears for everyone: its API answers 404, search leaves
its pages out, and AI apps no longer get its tools. Spaces, pages, change
sets and uploads stay; turned on again, everything is back.

## Not yet

Repositories on other git hosts; importing from Notion in the web app,
editing together at the same time, and notifications.
