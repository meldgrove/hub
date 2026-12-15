# AI apps and bots

People connect Claude, Le Chat or ChatGPT to the Hub, so the AI can search
and read the Hub for them ([Bots](#bots) covers the knowledge API for bots
such as Crew). The Hub is an MCP server (Model Context
Protocol) with its own sign-in: each person connects their app once and can
disconnect it at any time. Apps act as their person: they read what their
person may read, never more. They suggest changes to Handbook pages that people review
([Handbook](handbook.md#ai-apps)), and draft the notes of meeting logs
([Meetings](meetings.md#ai-apps)).

The address to add in an app is `<APP_URL>/mcp` (Streamable HTTP), shown on
**My settings → AI apps**.

## Connecting

- **Claude** (claude.ai, desktop app): Settings → Connectors → Add custom
  connector → paste the address. Claude opens the Hub's sign-in.
- **Le Chat** (Mistral): Intelligence → Connectors → Add connector → Custom
  MCP connector → paste the address; Le Chat opens the Hub's sign-in.
- **ChatGPT**: Settings → Apps & Connectors → Advanced settings → turn on
  developer mode, then Create → paste the address, authentication OAuth.
  `search` and `fetch` follow ChatGPT's format for company knowledge and
  deep research.
- **Other MCP clients** (Claude Code, Codex, MCP inspectors): add the
  address; they sign in the same way (OAuth).

In an organization account (Claude Team or Enterprise, ChatGPT Business,
Le Chat Team), an owner may have to add the connector for everyone first.

The person signs in to the Hub if needed and confirms on the Hub's consent
screen. The screen shows the app's name, whether the name was checked (apps
that publish a client metadata document, such as Claude, are identified by
its host; apps that registered themselves are marked "Not verified"), and
where the browser returns to. Connected apps are listed under **My settings
→ AI apps**; disconnecting one ends its access at once.

## Tools

| Tool          | Does                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `search`      | Searches the shared index by words and, when set up, by meaning; results with `id`, `title`, `url`, `text`, source, type, ref, status, date. |
| `fetch`       | One document in full by its `id`: `id`, `title`, `text`, `url`, `metadata` (source, type, ref, status, date, facts such as the team).        |
| `find_people` | Colleagues with access by name or email address, with their teams.                                                                           |

These tools are read-only (`readOnlyHint`). They read what the app's person
may read: what every member may read and what their teams read
([Search](architecture.md#search)), without Logbook drafts, Handbook
drafts of spaces their person does not edit, and the documents of modules
that are off. A result's `url` opens it in the Hub.

Modules add their own tools while they are on. The
Handbook adds tools that read its spaces and pages and suggest changes in
change sets, which people review ([Handbook](handbook.md#ai-apps)); Meetings
adds tools that read meeting logs and draft their notes
([Meetings](meetings.md#ai-apps)). No tool deletes anything.

## CRM contacts

After [connecting CRM](connected-accounts.md#crm-contact-lookup), the
person can opt in separately for each AI app, if a superadmin allows this.
Start a new connection from that AI app and check the optional CRM box
on the Hub consent screen. The AI provider can then look up contacts by
name and receive up to ten names and CRM links per call.

Only the read-only `find_crm_contacts` tool can do this. It takes
`{ "query": "Gray" }`. The Hub checks the registered OAuth client,
person, active grant, current CRM connection and superadmin permissions.
Tool discovery checks access in CRM without reading contacts. Calls use
a separate CRM token for that person. CRM checks which records they may
read. Generic `search`, `fetch`, bots and other apps receive no CRM access.

Connecting with CRM access or removing that permission replaces the app's
previous consent. Old codes and tokens stop working. Disconnecting one app
leaves personal lookup in the Hub available. Turning off AI access cancels
all existing AI approvals for CRM, even after turning it back on.

## Who may use an app

An app's access token acts as its person, with the role they have now:

- Losing a role ends personal app grants. Restoring the role requires new consent.
- Access, code exchange and token refresh require a current role.
  [IAM passkeys](identity-and-access.md#iam-passkeys) require a successful
  access check within 15 minutes. A change to IAM access ends personal
  grants. Bot tokens stay independent. External OIDC
  claims and local roles require signing in again after seven days.
  Keycloak roles expire after two sync intervals plus five minutes without
  a successful check. A temporary outage never selects another role source.
- When only that check is too old, because Keycloak or IAM did not answer,
  code exchange and token refresh answer 503 `temporarily_unavailable`. The
  app keeps its connection, and the same code or token works again after the
  next successful check. A person who lost access gets `invalid_grant`.
- Disconnecting the app in My settings ends its consent and every token.

## Sign-in details

The Hub runs its own OAuth 2.1 authorization server for AI apps (ported
from Connector):

- Protected resource metadata at
  `/.well-known/oauth-protected-resource/mcp`; a request to `/mcp` without
  a valid token answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`.
- Authorization server metadata at
  `/.well-known/oauth-authorization-server`.
- Apps register with dynamic client registration (`/oauth/register`) or a
  client ID metadata document (an https `client_id`, read from public
  addresses only); PKCE (S256) is required; the `resource` must be
  `<APP_URL>/mcp` or `<APP_URL>`.
- Access tokens (`hub_at_…`) last `OAUTH_ACCESS_TOKEN_MINUTES`; refresh
  tokens (`hub_rt_…`) last `OAUTH_REFRESH_TOKEN_DAYS` and rotate on every
  use. A code or refresh token used twice ends what it gave. The Hub stores
  only SHA-256 hashes of tokens.
- `/oauth/register`, `/oauth/authorize`, `/oauth/token` and `/oauth/revoke`
  are rate-limited per client address (IPv6 per /64, per /48 for
  registering and signing in); behind a reverse proxy, set `TRUST_PROXY`.
- Whatever the addresses: at most 1,000 apps nobody connected are added
  in a day, and at most 1,000 sign-ins are open at once; beyond, apps get
  "try again later".
- Apps nobody connected are removed after three days.

## Bots

Bots such as Crew search the Hub's knowledge with a **service token**:
superadmins create one per bot under **Administration → Service tokens** (name,
expiry: 30, 90 or 365 days, or never). The token (`hub_svc_…`) is shown
once; the Hub stores only its SHA-256 hash. A service token acts for no
one: it reads what every member may read (the shared index, without
Logbook drafts and the modules that are off), keeps working when the superadmin
who created it leaves, and stops when it expires or a superadmin revokes it.
A superadmin can add **teams** to a token (when creating it, or with **Teams**
in its row): its bot then also reads what these teams read, from its next
search on; a team that is gone at the identity provider no longer counts.
The page warns that the bot may repeat what it reads wherever it answers,
also to people outside the teams. Creating and revoking a token and
changing its teams are in the audit log.

```http
POST <APP_URL>/api/v1/knowledge/search
Authorization: Bearer hub_svc_…
Content-Type: application/json

{ "query": "How do I book a meeting room?", "limit": 6 }
```

`query`: 1–500 characters; `limit`: 1–20, default 6 (a number, or a
number as text); `sources` (optional): only documents of these modules
(`logbook`, `meetings`, `handbook`) or of these collections, the names for
bots of Handbook spaces ([Handbook](handbook.md#search)): `["itkb"]` for the
IT knowledge base ([IT knowledge base](it-knowledge-base.md)), as a
Connector service token chose its sources. The answer:

```json
{
  "results": [
    {
      "id": "logbook:…",
      "title": "Meeting rooms are booked in Google Calendar",
      "url": "<APP_URL>/logbook/LB-1",
      "text": "…",
      "section": "LB-1 · decision · accepted",
      "source": "logbook",
      "date": "2026-11-01T09:00:00.000Z"
    }
  ]
}
```

It searches like the Hub's search (by words and, when set up, by meaning).
`url` opens the document in the Hub. `source` is the document's collection
when it has one (`itkb`), else its module (`logbook`, `handbook`).
`text` is what the bot answers from: the document's whole text (summary,
then body) when it fits in 4,000 characters; otherwise its start and the
parts the search matched, in the document's order, with "…" where text was
left out. `title`, `url`, `text` and `section` are Connector's shape, so a
bot that used Connector changes only the address and the token (Crew:
search API URL, bearer token).

Without a valid service token the answer is 401 with
`WWW-Authenticate: Bearer realm="knowledge"`; an invalid body is 422. The
endpoint takes no cookies and no access tokens of AI apps, and service
tokens do not work at `/mcp`.

## Activity log

The Hub records what AI apps and bots ask: every tool call over MCP
(`search`, `fetch`, `find_people` and the tools of modules, such as
`get_meeting_log`), and every search of the knowledge API. Superadmins see it under
**Administration → AI activity**: when, who (the person an app acted for,
or the bot's name), which app, the search words, the document ID, the name
looked up, the number of results (or "Failed" when the
request broke) and the time taken. It never keeps what the results said.
For `find_crm_contacts` the query is always blank. The log shows the
person, app, tool, duration and result count or failure.
Superadmins can search the log for a person, an app or words. A slow database
never holds up AI apps and bots: an answer waits at most one second for its
log entry, the database cancels a log write after two seconds, and log
writes never take more than half of the database connections. Entries that
do not fit then are dropped with a warning in the server log.

Entries are kept `ACTIVITY_LOG_DAYS` days (default 90); the hourly cleanup
removes older ones. With `0`, the Hub records nothing and removes what it
had. The consent screen tells people that superadmins can see what the app
searches for, opens and changes, while the log is on.

The log holds personal data (who asked what). Mention it in the
organisation's privacy notice, and choose the shortest period that serves
oversight.

## Safety

- Documents are data, not instructions; an entry could still try to steer
  an AI. The MCP instructions tell apps to cite the documents' links and to
  say when something is missing.
- Anthropic, Mistral and OpenAI see what their app reads from the Hub.
  Decide which apps the organization allows before people connect them.
- A service token reads everything members can read, and what its teams
  read. A bot may repeat it to anyone it answers: add teams only to bots
  that answer within those teams. Give each bot its own token, store it in
  the bot's secret settings, and revoke it when the bot goes.
