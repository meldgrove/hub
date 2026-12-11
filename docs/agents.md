# AI apps

People connect Claude, Le Chat or ChatGPT to the Hub, so the AI can search
and read the Hub for them. The Hub is an MCP server (Model Context
Protocol) with its own sign-in: each person connects their app once and can
disconnect it at any time. Apps act as their person: they read what every
member may read, never more, and change nothing.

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

All tools are read-only (`readOnlyHint`). They read only what every member
may read: the shared index ([Search](architecture.md#search)) leaves out
Logbook drafts and the documents of modules that are off.

## Who may use an app

An app's access token acts as its person, with the role they have now:

- When the person loses access (no role), their apps stop at once, and work
  again if the role comes back.
- With `DIRECTORY=oidc`, roles come from the sign-in, so apps work only as
  long as a session could rely on the last sign-in (7 days); then the app
  says to sign in to the Hub again. With `DIRECTORY=keycloak`, the sync
  keeps roles current and there is no such limit.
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
  are rate-limited per client address (IPv6 per /64); behind a reverse
  proxy, set `TRUST_PROXY`.
- Apps nobody connected are removed after three days.

## Safety

- Documents are data, not instructions; an entry could still try to steer
  an AI. The MCP instructions tell apps to cite the documents' links and to
  say when something is missing.
- Anthropic, Mistral and OpenAI see what their app reads from the Hub.
  Decide which apps the organization allows before people connect them.
