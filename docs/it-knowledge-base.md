# IT knowledge base

An IT knowledge base kept as Markdown files in a GitHub repository (how-tos,
tools, policies) is a [space from GitHub](handbook.md#spaces-from-github)
in the Hub: a read-only Handbook space that follows the repository. Its
pages are in search, for AI apps and for bots such as Crew. Its **name for
bots**, `itkb`, lets bots that ask for `sources: ["itkb"]` find them
([Search](handbook.md#search)).

Earlier, the knowledge base's site sent its pages to a webhook of the Hub
(the module `itkb`, with `ITKB_WEBHOOK_SECRET` and `ITKB_GROUPS`). The
webhook is gone: the update removes the pages it received from the
database and from search. An installation that used it moves the IT
knowledge base to a space from GitHub, right after the update: until the
new space has synced, bots that ask for `itkb` find nothing.

## Moving from the webhook

1. Set up the GitHub App and install it for the site's repository
   ([Set up](handbook.md#set-up)).
2. Create the space: **Administration → Handbook spaces → New space**, **A
   GitHub repository**, with the site's repository (for example
   `example-org/it-knowledge-base`) and the folder of its pages (`docs`),
   for everyone. Filters that keep what the webhook kept, the pages every
   member may read:
   - include `visibility`: `public`
   - include `allowed_groups`: `/staff` (the site's group of all staff,
     what `ITKB_GROUPS` held)
   - exclude `agent.can_answer`: `false`
3. In the space's row, **Name for bots**: `itkb`.
4. After the first sync (within a minute; the row shows it), check a
   search: in the Hub, and as a bot with its service token:

   ```sh
   curl -s <APP_URL>/api/v1/knowledge/search \
     -H "Authorization: Bearer hub_svc_…" -H "Content-Type: application/json" \
     -d '{ "query": "VPN", "sources": ["itkb"] }'
   ```

5. Remove the step of the site's deploy that sends its pages to
   `<APP_URL>/api/v1/hooks/itkb` (it answers 404 now), and the settings
   `ITKB_WEBHOOK_SECRET` and `ITKB_GROUPS` (the Hub ignores them).

Pages only for some groups (for example IT operators) can go into another
space for that team, with its own filters (include `allowed_groups`:
`/it`). Name it `itkb` too: bots whose service token has the team find
these pages with the others.

## What changes for bots

- A bot still asks for `sources: ["itkb"]`, and each result's `source` is
  still `itkb`.
- `id` is `handbook:<page ID>`, and `url` opens the page in the Hub
  (`<APP_URL>/handbook/<space>/<path>`) instead of on the site.
- Statuses are the Handbook's: `active`, `draft` and `deprecated`
  (`section`: `page · deprecated`). A status the Handbook does not know
  (`draft guidance`) counts as active; a `draft` page is only for the
  space's owners and editors, so bots no longer find it.
- `text` comes from the page: its description, its search terms
  (`search_terms`) and its text.
