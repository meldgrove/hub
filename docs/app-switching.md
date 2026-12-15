# Switch between Meldgrove apps

The sidebar shows the short app name, even in administration. Open
it to see the apps available to the signed-in person. The checked app goes home in the current tab. Another
app opens in a new tab. Older frames have a separate switcher button
beside the home link. On a phone, open the sidebar first.

A connection covers the whole installation. People never have to link
sessions. A shortcut grants no data access. Personal CRM contact lookup
and permission for AI apps still need their own approvals.

## Connect an installation

1. Use distinct HTTPS origins without a path, credentials or trailing
   slash. Each installation needs its own sign-in client at the same
   OpenID Connect provider. The provider must give the same person the
   same subject in both clients. Email addresses never match accounts.
2. On Hub, set the variable for each approved destination below. On each
   destination set `HUB_ORIGIN` to Hub's `APP_URL`. Restart after changing
   the environment. Both servers must reach each other's
   `POST /api/v1/hooks/switcher`. Allow `X-Meldgrove-Origin` and
   `X-Meldgrove-Destination`. Keep request and response bodies out of logs.
3. Explicitly assign the same person as superadmin in both installations.
   Ordinary admins never gain this role automatically.
4. Sign in to the destination as that person. Open **App switcher** in the
   location below. Verify the Hub address and choose **Create connection code**.
5. Sign in to Hub with the same account. Under **Administration → App
   switcher**, verify the destination address and enter the code within
   ten minutes. Choose **Connect**. The code works once. A new code
   replaces an unused one.

| App      | Variable in Hub   | Where to create the code      |
| -------- | ----------------- | ----------------------------- |
| CRM      | `CRM_ORIGIN`      | Administration → Settings     |
| Event    | `EVENT_ORIGIN`    | Administration                |
| IAM      | `IAM_ORIGIN`      | Admin → Settings              |
| Helpdesk | `HELPDESK_ORIGIN` | Administration → Integrations |
| Backup   | `BACKUP_ORIGIN`   | Updates                       |

The operator can omit any app. An origin alone grants no access. Each
installation connects to one Hub. Hub accepts one installation per app.
Upgrading leaves existing personal switcher links inactive.

Existing Backup connections keep working with the same origin. Rename
`BACKUPS_ORIGIN` to `BACKUP_ORIGIN` when updating the environment. If both
are present, Hub uses `BACKUP_ORIGIN`.

## How links stay current

Connected servers exchange the signed-in person's issuer and subject over
HTTPS. Hub asks each destination whether that identity can enter. The
answer contains no records, role names, group paths or email addresses.
Hub authenticates each installation with a separate switcher credential.
The credential is encrypted in Hub. The destination derives its copy
from a random salt and its local secret. Neither appears in a menu URL.

An open destination session is unnecessary. The destination must be
able to confirm access from current local assignments or fresh directory
information. Unknown, denied and unavailable apps stay hidden. Opening a
shortcut still requires the destination's sign-in and permission checks.

With `DIRECTORY=keycloak`, Hub can check the same account again when
previously verified groups expire. Each app must still have an active
assignment for the same issuer and subject. Hub checks the enabled
account and its direct group paths once per menu. A connected app sends
keyed hashes of the allowed paths for this person. Hub keeps the
memberships private.

- CRM and Backup require an exact full path. IAM also accepts a
  configured name for a top-level group. IAM superadmin groups count
  only for people reviewed for that role.
- Helpdesk and Hub also accept subgroups of their role groups.
- Event checks local assignments or live IAM status independently.

For external sign-in claims, use `groups` with full Keycloak group paths.
If groups are only available at sign-in, sign in directly to refresh them.
This check only controls shortcuts. It never renews a session, role or grant.

The menu refreshes on focus and every 30 seconds. It keeps the current
person's links visible while waiting for the result. Connected apps request
their menu through Hub. A person can switch from CRM to Event even if Hub
itself is hidden. If Hub is offline, use each app directly.

## Disconnect

A superadmin can choose **Disconnect** in either installation. Sign-out
does not disconnect an app. If the other server is offline, the local
credential stops working immediately. Disconnect the stale entry there
before reconnecting. Changing origins, issuer or encryption keys can
also require a new pairing. Disconnect before changing those settings.
