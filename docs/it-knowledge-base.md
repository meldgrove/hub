# IT knowledge base

The IT knowledge base is a site of Markdown pages (how-tos, tools,
policies). Its pages show up in the Hub's search, for AI apps
([AI apps and bots](agents.md)) and for bots such as Crew. A result opens
the page on the site; the Hub has no pages of its own for them.

The site sends its pages to the Hub after each deploy: every page with its
text, then the list of all its pages. The Hub keeps a copy of each page for
search and removes the pages the site no longer lists. The site stays the
record.

## Which pages

The IT knowledge base offers its pages in search to every member, so the
Hub keeps only the pages every member may read:

- public pages,
- pages for one of the groups in `ITKB_GROUPS`, the site's group for all
  staff.

It leaves out pages only for other groups (for example IT or HR
operators), and pages the site marks as not meant for answers
(`agent.can_answer: false`). A page that is no longer for everyone leaves
the Hub with the next delivery. A change of `ITKB_GROUPS` counts from the
site's next deploy.

Pages marked deprecated or as draft guidance keep that status in search.
Search finds a page by its title, description, text and search terms.

## Set up

1. Create a secret of at least 32 characters, for example
   `openssl rand -hex 32`, and set it as `ITKB_WEBHOOK_SECRET`.
2. Set `ITKB_GROUPS` to the site's group of all staff, for example
   `/staff` (several groups separated by commas).
3. On the site, send the memory export to
   `<APP_URL>/api/v1/hooks/itkb` with the same secret (for Connector the
   same script takes another address and secret).

Without `ITKB_WEBHOOK_SECRET`, the webhook answers 503. While the module is
off (**Administration → Modules**), it answers 404 and search leaves out
its pages; the pages already received stay.

## The webhook

`POST <APP_URL>/api/v1/hooks/itkb`, JSON, at most 2 MB. The site signs
each delivery: `itkb-timestamp` is the time in seconds, `itkb-signature` is
`sha256=` and the hex HMAC-SHA256 of `<timestamp>.<raw body>` with the
secret. The Hub refuses a wrong signature and a timestamp more than five
minutes off (401). Deliveries are the same as Connector's
(`packages/shared/src/api/itkb.ts`):

- `page.changed`: `page` (ID, title, description, search terms, type,
  status, visibility, allowed groups, last change, file in the repository,
  address on the site, `agent`) and `chunks`, the page's text in order.
  The Hub stores the page or, when it is not for everyone, removes it.
- `export.completed`: `page_ids`, every page of the export. The Hub removes
  the others.

The answer is `{ "ok": true, "message": "Stored" }` (or what was left out
or removed); errors are `{ "error": { "code", "message" } }`. A delivery
carries the whole page, so repeating it changes nothing.
