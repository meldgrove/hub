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
space's owners and editors until the draft is published (`active`).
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
  (every version, who changed it and how; **Restore this version** brings
  an old text back as a new version), **Copy link**, **Download the
  Markdown file** and a menu with more (new page below, move or rename,
  delete).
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
- An **archived** space can only be read.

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
   lines marked, to resolve before merging.
5. **Revert** on a merged change set undoes all its pages at once, as a new
   change set.

**Close** shelves a change set; **Reopen** brings it back. Nothing is lost:
every version stays in the page's history, deleted pages go to the space's
trash, closed change sets stay readable.

## Editing together

Only one person edits a page at a time: the editor holds a **lock** while
someone types, and others see who has the page open. Editors can take it
over; the other person's text stays saved as a draft. After 30 minutes
without typing the lock ends. Unsaved text is saved as a draft every few
seconds. If the page changed while someone edited it, saving combines both
changes; if both changed the same words, the lines are marked to resolve:

```
<<<<<<< yours
your lines
=======
the current lines
>>>>>>> current
```

## Setting up a space

Admins create spaces under **Administration → Handbook spaces**: a name,
the short name for the address, who reads it (everyone, or chosen teams),
its owners and a **template**, what the space starts with. Every template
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
changes a space's access and owners later, and archives it.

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

## Search

Pages are documents in the Hub's search (source `handbook`), for the
people who read their space: pages of spaces for everyone for every member
and the bots, pages of team spaces for those teams and the space's owners
and editors, drafts (and the pages below them) only for owners and editors.
Pages in the trash leave search. When a space's access, its people or a
page's status changes, the worker updates the pages within a minute.

## AI apps

A person's connected AI app works with the Handbook as that person: it reads
the spaces they read and suggests changes in change sets; it never edits
live pages, merges, reviews or changes a space
([AI apps](agents.md#tools)). The Hub's `search` and `fetch` find pages
too.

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

To bring existing documents in, give them to an AI app and let it create
the pages in a change set (`get_space_schema`, then `create_page`); an
editor reviews and merges it.

## When the module is off

The Handbook disappears for everyone: its API answers 404, search leaves
its pages out, and AI apps no longer get its tools. Spaces, pages, change
sets and uploads stay; turned on again, everything is back.

## Not yet

Git repositories as read-only spaces, moving pages in from Notion, editing
together at the same time, and notifications.
