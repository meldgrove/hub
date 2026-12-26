# Identity and access

Staff sign in through one OpenID Connect provider. A fresh Hub can use
[IAM passkeys](#iam-passkeys) or [bundled ZITADEL](#bundled-zitadel). Existing installations stay on their
external provider by default. For external sign-in, choose one `DIRECTORY`
mode. The default `oidc` reads groups, `keycloak` syncs them, and `local`
uses explicit Hub assignments. A failed group check never switches modes.
A new installation records the issuer, client ID and mode before accepting
sign-ins. Existing installations must [review staff identities](#review-staff-identities).

Opening a protected page without a local session checks the shared
login once. With an active login and access to Hub, the requested
page opens directly. Otherwise sign in or check the error shown.
The app switcher, bookmarks and direct links work the same way.

For Keycloak or another external provider, register `<APP_URL>/` as
the exact post-logout redirect URI, including the final slash. **Sign
out** ends the app session and sends this browser to the provider's
end-session endpoint on the issuer origin. If the app cannot start
shared sign-out, including for sessions created before the upgrade,
sign out at the provider too. Other apps can keep their own sessions
until notified or until those sessions expire.

## Roles

| Role       | May                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Member     | Use the Hub, search and personal settings.                                                                                                                                           |
| Admin      | Also manage access, modules and content settings. See directory status.                                                                                                              |
| Superadmin | Also manage app connections, software updates, the AI model, service tokens, CRM contact settings and GitHub sources. Check and sync the directory. Read audit and AI activity logs. |

**On upgrade, existing admins stay admins.** For external sign-in, assign the first superadmin
explicitly. With groups, set `GROUP_SUPERADMINS` to a dedicated provider
group. The default `-` grants this role to nobody. With local assignments,
use the [reviewed operator command](#local-assignments-directorylocal).
A superadmin can assign the role to another person in local mode.
An ordinary admin cannot edit a superadmin or grant that role.

In either group mode, configure `GROUP_MEMBERS` and `GROUP_ADMINS` too.
A subgroup counts for its parent and the higher role wins. First sign-in
and email addresses never grant a role. Remove the old `ADMIN_EMAILS`
setting. It has no effect.

Admins open **Administration** from the user menu or the shield in the
header. The sidebar lists the pages their role can open. **Back to Hub**
on the left and **×** on the right return to the last Hub page with its
filters. Both open the overview after a direct visit to an administration
link. Other pages under `/admin/…` show "not found".

## Teams

In group modes, teams are the direct subgroups of `GROUP_TEAMS` (default `/teams`): with
`/teams/Programs` and `/teams/Finance`, there are two teams. Someone in a
deeper subgroup, such as `/teams/Programs/Berlin`, counts for `Programs`.
A person can be in several teams. Teams appear next to each person in the
search and in My settings. `GROUP_TEAMS=-` turns teams off.

## Sign-in

Register a client at the provider with this redirect URL:

```
<APP_URL>/api/auth/callback/oidc
```

and set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. The
provider must return an ID token and the email address (scopes `openid email
profile`). The Hub keeps the account tied to the same provider subject. Its
discovery document must include `issuer` and `jwks_uri` so the app can verify
ID tokens.

The issuer must match exactly, including any trailing slash. Use the
organisation's own provider, where people cannot choose their address or
groups themselves.

## Sign-out everywhere (back-channel logout)

When someone signs out at the provider, or an admin there ends their
sessions, the provider can tell the Hub to end its session too (OpenID
Connect Back-Channel Logout). Set the client's back-channel logout URL to:

```
<APP_URL>/api/auth/backchannel-logout
```

The provider must reach this address from its server. The Hub checks the
logout token's signature with the provider's keys (`jwks_uri`), its issuer,
audience and age, and then ends the session it names (`sid`) or, without
one, every session of the person (`sub`).

In Keycloak: the client's **Settings → Logout settings**, turn on
**Backchannel logout session required** and set **Backchannel logout URL**.

Without it, an external session at the Hub ends when it expires (after at most a week
without use) or when the person signs out of the Hub.

## Bundled ZITADEL

Start with an empty Hub database or [transfer an existing Hub](#transfer-a-keycloak-hub).
ZITADEL verifies the identity. IAM checks the passkey and approves Hub
access. Hub admins assign each person's role and teams locally.

The [IAM installer](https://github.com/meldgrove/iam/blob/main/docs/bundled.md)
registers a confidential Hub web client in ZITADEL. Use the complete
generated `state/clients/hub.env` file for the target installation. Keep
the file private. The client uses authorization code, S256 PKCE, client
secret Basic, RS256 and the scopes `openid email profile`. Check the
registered URLs against the Hub host.

| Purpose             | Example                                               |
| ------------------- | ----------------------------------------------------- |
| Redirect            | `https://hub.example.org/api/auth/callback/oidc`      |
| Back-channel logout | `https://hub.example.org/api/auth/backchannel-logout` |
| After logout        | `https://hub.example.org/sign-in`                     |

Web, worker and operator commands must use the same generated settings.
These examples show the expected hosts and modes.

```dotenv
APP_URL=https://hub.example.org
OIDC_ISSUER=https://login.example.org
OIDC_PROVIDER_NAME=ZITADEL
OIDC_PKCE=true
IAM_ORIGIN=https://iam.example.org
IAM_BUNDLED=1
IAM_NATIVE=0
DIRECTORY=local
```

Keep the generated `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and
`IAM_ZITADEL_TOKEN` together. IAM already registered the dedicated token
for this client. Never generate a replacement locally. Leave
`IAM_PILOT_TOKEN` unset. Use three distinct HTTPS host names, without
a path, trailing slash or port. Hub pins these hosts, the client ID and
the mode on first startup. Changing them or using `people map` to enter
or leave this mode stops the operation.

Start the worker before signing in. Approve the person for Hub in IAM,
then follow [Local assignments](#local-assignments-directorylocal).
Use the inventory's entire `target`, including `bundled` and `app`, in the
review file. First sign-in records the subject and grants no role.
Admins and superadmins need protected recovery in IAM. Token groups
never assign a role or team.

Each sign-in needs both a current IAM passkey session and a matching
roster revision. The browser session expires 12 hours after the original
authentication. Sensitive actions require verification within five minutes.
A signed logout ends just the named browser session.

For a new installation, use the [guided installer](https://github.com/meldgrove/iam/blob/main/docs/bundled.md#connect-hub-and-crm)
with `sudo ./meldgrove install hub --bundled /private/hub.env`.
After setting up HTTPS, approve Hub for the verified first superadmin
in IAM. Attempt Hub sign-in once to register the subject without access.
Run `sudo ./meldgrove first-admin hub` and confirm the exact numeric
subject, issuer and destination. Sign in again and check the role.
Use local assignments for subsequent users.

For a manual installation, pipe a private JSON object containing only
the verified `subject` as a string to
`node apps/server/dist/cli.mjs people bundle-first` inside the web
container. Check the returned assignment, then repeat with the same input
and `--apply CHECKSUM`. Both steps require protected recovery and a live
IAM approval. Any existing role blocks this command.

The worker polls the IAM roster every five seconds. A missing person or a
changed revision clears roles, teams, sessions and personal grants.
Renewing a personal AI token requires a live IAM check. Browser requests,
AI access and scheduled work stop after 15 minutes without a successful
check. A new sign-in cannot extend a stale roster. Independent service
tokens remain valid.

### Transfer a Keycloak Hub

This is a one-way change on an **offline copy**. Hub needs a pinned
Keycloak, external OIDC or local directory. The same procedure covers all
three. A native, pilot or previously bundled source is ineligible. Run a rehearsal first. Keep delivery to
other systems blocked. The commands contact the target IAM over HTTPS.

1. Verify the owner of each account receiving access independently at
   both providers. Enroll passkeys and approve Hub access in bundled IAM
   for these people. Confirm protected recovery for all administrators.
   An unused Keycloak member can [wait for an invitation](#invite-a-deferred-member).
   Resolve other unknown owners in the source before proceeding. Freeze
   changes to access. For Keycloak, check a final sync and any skipped
   accounts. For OIDC, verify the last sign-in roles independently.
   For local roles, check each assignment. Review teams and at least
   one enabled superadmin.
2. Stop Hub web and worker. Back up the database, uploads and configuration.
   Restore the database and uploads separately. Point `DATABASE_URL`
   and `FILES_DIR` at the copies. Preserve `ENCRYPTION_KEY` and supply
   `AUTH_SECRET`. Replace old identity settings with **all** entries
   from the target IAM transfer's `state/clients/hub.env`. Check that
   no older settings override them. Remove Keycloak service credentials,
   old group scopes and pilot settings. Leave `IAM_NATIVE=0`.
   Keep the copy private and run only migrations and the CLI.
   In an isolated Compose project, run migrations with
   `docker compose run --rm -T --no-deps migrate` and prefix each
   `node` command for the CLI with `docker compose run --rm -T --no-deps web`.

   ```sh
   umask 077
   APP_ROLE=migrate node apps/server/dist/main.mjs
   node apps/server/dist/cli.mjs people bundle-inventory > review.json
   ```

3. Check both authorities. Match each Hub `id` and source `from` to
   the verified ZITADEL subject. Never infer ownership from an email.
   For every person receiving access, enter that unique numeric
   subject as a JSON **string** in `to`. For a Keycloak member who has
   never signed in, the reviewer may add `"defer": true` and leave `to`
   null. The member must have no sessions and either no authentication
   account or one untouched OIDC link from a reviewed `people map`.
   Hub checks the original subject, empty credentials and matching map
   audit event again on apply. Stop on any other link.
   The copy keeps the ID and
   history but removes team assignments, roles and sign-in. Keep `to` null
   without `defer` for disabled people and those without a role. Their
   email addresses remain reserved and the invitation command rejects them.
   Confirm each existing role
   and list of team IDs. Check team names, shares and proposed keys. Active teams
   become local and inactive teams stay retired. Set `reviewed` to
   `true` for every approved person and team. Keep all other values
   and the order unchanged. Store the file privately outside Git.
4. Check the dry run's counts and repeat with its exact checksum.
   Connect directly to the copy and close other database clients, including
   idle pools. Apply refuses concurrent clients visible in `pg_stat_activity`.
   This snapshot cannot prove the database is a copy or prevent reconnects.
   Verify the destination and keep web and worker stopped.

   ```sh
   node apps/server/dist/cli.mjs people bundle < review.json
   node apps/server/dist/cli.mjs people bundle --apply CHECKSUM < review.json
   ```

   Both commands read IAM's current Hub roster and check administrator
   recovery. A changed assignment revision requires another review and
   dry run. Apply writes the roster and local assignments together.
   Existing IDs, ownership, history, uploads, Google and Notion links
   and service tokens stay in place. Old sign-in credentials, sessions,
   pending links, personal AI grants and local CRM tokens are cleared.
   Reconnect personal apps as needed.

5. Start the copy's worker and web privately. Check a fresh passkey sign-in,
   admin access, a member's team shares and uploads, and a denied account.
   Verify a separate recovery superadmin with an independent passkey.
   For a new backup identity, approve Hub in IAM and follow
   [local assignments](#local-assignments-directorylocal) after transfer.
   Switch traffic only after these checks. Keep the original stopped.

Before traffic switches, stop and isolate the copy. Reconcile any access
withdrawals and expire stale sessions before restoring the original
provider, routes, database and uploads together. Discard the failed copy.
Neither `people map` nor `people bundle` reverses the
transfer. Once writes resume, reconcile changes before restoring a backup.

### Invite a deferred member

Keep the original private review. Verify the owner against the original
directory record and the new IAM identity. Link the IAM user to the person
before passkey enrollment. Grant Hub sign-in through the reviewed group or
individual approval. Wait for the worker to see the new approval. Complete
the link before the member opens Hub. No invitation email is sent.

1. Copy the full current `target` from `people inventory` into a private
   JSON object. Add the deferred Hub `id` and original Keycloak `from`
   from the transfer review, the verified ZITADEL `subject` as a numeric
   string and `"reviewed": true`. Never link by email.
2. Run the operator command in the Hub container. Check the original ID,
   destination and approval before repeating with the dry-run checksum.

   ```sh
   node apps/server/dist/cli.mjs people bundle-link < invitation.json
   node apps/server/dist/cli.mjs people bundle-link --apply CHECKSUM < invitation.json
   ```

3. The link can be used once. Sign-in still requires a separate
   [local assignment](#local-assignments-directorylocal). Grant the member
   role and review teams. Confirm the original ID at the next sign-in.
   Removing or changing the IAM group approval clears the local assignment
   on roster refresh. Review access again before granting it back.

## IAM passkeys

In **My settings → Account**, choose **Edit name and passkeys**. IAM opens
your account on the login host. You can change your display name and manage
passkeys there without an IAM admin role. Hub gets the new name at your
next sign-in. Use an IAM version that serves `/account` on the login host.

Use an empty Hub database. Existing installations cannot migrate to or
from this mode with `people map`. Register Hub as a confidential Meldgrove
client in IAM. Set the exact addresses for this installation.

| Purpose             | Example                                               |
| ------------------- | ----------------------------------------------------- |
| Redirect            | `https://hub.example.org/api/auth/callback/oidc`      |
| Back-channel logout | `https://hub.example.org/api/auth/backchannel-logout` |
| After logout        | `https://hub.example.org/sign-in`                     |

Set `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` from IAM. Use the same
settings for the web process, worker and operator commands.

```dotenv
APP_URL=https://hub.example.org
IAM_NATIVE=1
OIDC_ISSUER=https://login.example.org
OIDC_PROVIDER_NAME=IAM
DIRECTORY=oidc
GROUP_MEMBERS=/hub
GROUP_TEAMS=/teams
```

Use the bare login origin without a trailing slash. Leave Keycloak service
credentials unset. Hub uses the code flow with S256 PKCE, client secret in
the POST body, RS256 and the scopes `openid profile email groups`. Enable
the person's account and approve the member and team groups in IAM.
Everyone needs the member group or a subgroup, including admins. Hub
creates a member on the first successful sign-in. Email never links
accounts. Hub ignores `GROUP_ADMINS` and `GROUP_SUPERADMINS` in this mode.

Before granting admin or superadmin, an IAM superadmin enables protected
recovery for this person. Hub denies privileged sign-in without that
protection. Have the person sign in as a member first. Run
`node apps/server/dist/cli.mjs people inventory`. Check the person's exact
subject in IAM. Follow steps 2 and 3 of
[Local assignments](#local-assignments-directorylocal), using the
inventory's exact `target` (mode `native`), local ID and subject. Use
`people admin` or `people superadmin` to grant the role, or `people member`
to remove that privilege. Applying a change ends the person's sessions and
personal grants. They must sign in again.

The browser session lasts up to 12 hours from the IAM passkey verification.
Hub asks for another verification after five minutes when changing admin
settings, granting Handbook access, connecting accounts or approving AI
access. Retry the action after verifying. **Sign out** ends the shared IAM
session and the connected apps on this browser. Other devices stay signed in.

Hub rechecks IAM access silently after five minutes. A missed notification
or an IAM outage can leave access working for at most 15 minutes from the last
successful check. This includes the app switcher, scheduled briefs and
personal AI access and refresh tokens. Changed permissions require a new
sign-in and new consent for personal grants. Independent service tokens
remain valid.

## Keycloak (`DIRECTORY=keycloak`)

The Hub reads the role groups and the teams through the Keycloak Admin API:
every `DIRECTORY_SYNC_MINUTES` (default 15) for everyone, and at each sign-in
for the person signing in. Everyone in the groups can be found in the
search right away, before their first sign-in; someone removed from the
groups loses access at the next sync or sign-in.

1. Create the groups, e.g. `/hub` (everyone who may use the Hub),
   `/hub-admins`, `/hub-superadmins` and `/teams` with one subgroup per team, and set the
   `GROUP_*` variables to their paths. To let the whole organisation in,
   point `GROUP_MEMBERS` at a group everyone is in.
2. Create a confidential OpenID Connect client (standard flow) with the
   redirect URL above, and the back-channel logout URL.
3. In the client, turn on **Service account roles**, and under **Service
   account roles** assign the role `view-users` of the client
   `realm-management`. (Or use another client for this:
   `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET`.)
4. Keycloak 26.8.2 and later: under that client's **Client scopes**, add
   `kc-admin-api` as a **Default** scope. The Admin API refuses tokens
   without the audience it adds (HTTP 401).
5. Set `DIRECTORY=keycloak` and `OIDC_ISSUER=https://<host>/realms/<realm>`.

Superadmins can check the connection and start a sync on **Access**.
An unavailable Admin API denies new sessions. A failed sync runs again after
a minute, then at the next interval. Existing roles expire after two sync
intervals plus five minutes without a successful check (35 minutes by
default), so one missed sync locks nobody out.
A successful empty sync removes every group role. A missing group fails
the sync without extending access. The sync skips conflicting or disabled
accounts. Email alone can never claim an existing Hub ID.

## Other providers (`DIRECTORY=oidc`)

The Hub reads the groups claim of each sign-in (`OIDC_GROUPS_CLAIM`, default
`groups`), from the ID token or, when it is not there, from the userinfo
endpoint. UserInfo must identify the same person as the ID token. If the
Hub cannot verify the groups from UserInfo, it refuses the new sign-in.
People appear in the Hub after their first sign-in. A changed group takes
effect at the next sign-in, which the Hub requires after at most a week.

Set the `GROUP_*` variables to the values the claim holds. Teams need full
group paths in the claim (such as `/teams/Programs`); with other values, set
`GROUP_TEAMS=-`.

| Provider           | Groups claim                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Keycloak           | Client scope or mapper "Group Membership", claim `groups`, **Full group path** on: values like `/hub` and `/teams/Programs`.                    |
| Microsoft Entra ID | Token configuration → groups claim: values are group object IDs (set `GROUP_*` to them, no teams), or app roles with `OIDC_GROUPS_CLAIM=roles`. |
| Authentik          | Scope `profile` includes `groups` (group names, no teams).                                                                                      |
| Authelia, Zitadel  | Request the groups scope (`OIDC_SCOPES=openid email profile groups`); check the claim name in the provider's documentation.                     |

A group value counts for a configured group when it is the same, or a
subgroup path below it (`/hub/berlin` counts for `/hub`). Leading and
trailing slashes do not matter.

## Local assignments (`DIRECTORY=local`)

Use this mode when the provider supplies no usable groups. The provider
still authenticates staff. Even an admin group has no effect. Every new
person starts without a role or teams.

1. Ask the intended superadmin to attempt sign-in once. Hub records the subject
   and denies the session. Use the private inventory below to find the
   local ID. Verify the subject at the provider.
2. Save the following as a private `admin.json` with the exact values from
   the inventory. Set `reviewed` only after verifying the mapping.

   ```json
   {
     "target": { "issuer": "https://id.example.org", "client": "hub", "mode": "local" },
     "id": "91eb83ac-6c8c-46c8-8200-7daa0aeea304",
     "subject": "staff-104",
     "reviewed": true
   }
   ```

3. Run a dry run. Check the result and use its checksum to apply. The
   same audited command recovers a superadmin. Use `people admin` in
   both steps for an ordinary admin.

   ```sh
   node apps/server/dist/cli.mjs people superadmin < admin.json
   node apps/server/dist/cli.mjs people superadmin --apply CHECKSUM < admin.json
   ```

4. Sign in again. In **Administration → Access → Without access**, open
   **Edit access**. Verify the subject, choose a role and enter team names
   separated by commas. A new team name creates that team. Nobody can
   change their own assignments. Saving ends this person's
   sessions and personal app grants. They must sign in again. Local roles
   require a fresh sign-in at least every seven days. The app switcher
   can show Hub as soon as the local assignment is active. Opening Hub
   and approving connections still require a current sign-in.

## Review staff identities

For a move from Keycloak to bundled IAM, use
[Transfer a Keycloak Hub](#transfer-a-keycloak-hub).

Use this procedure on the first upgrade with existing accounts and when
changing the issuer, client ID or directory mode. Startup stops if the
database and configuration disagree. The operator runs these commands
from the built app with the target configuration. With Compose, prefix
each `node` command with `docker compose run --rm -T --no-deps web`.
Run only against the intended database.

1. Rehearse on an isolated restore with outbound delivery blocked. Back
   up the database, uploads and configuration. Stop web and worker. Run
   database migrations with the new image. Keep the database running.
2. Save a private review file and an unchanged copy for rollback.

   ```sh
   umask 077
   node apps/server/dist/cli.mjs people inventory > review.json
   ```

3. Check `source` (null on a legacy upgrade) and `target`. Verify every
   local ID independently against the two directories. For each person,
   keep `id` and `from`, set `to` to the new subject, then set `reviewed`
   to true. Use null to disable a person without a replacement. Never
   infer ownership from an email. For teams, `to` is the Keycloak group
   ID, full claim path, or `local:` followed by the lowercase team name.
   A null target retires the team. Check owners and team shares before
   approving any change. Never leave a source key as a target without
   verifying it at the destination.
4. Run both commands with the same reviewed file and database. Check
   counts and copy the dry run's checksum into the second command.
   Missing, duplicate, stale and unreviewed entries stop the operation.

   ```sh
   node apps/server/dist/cli.mjs people map < review.json
   node apps/server/dist/cli.mjs people map --apply CHECKSUM < review.json
   ```

5. Restart with the target settings. Check the audit log, a private
   Handbook space, its team shares, a disabled person and an ordinary
   member. Local IDs, ownership, bot tokens and Google and Notion links
   stay in place. Old sign-in credentials, sessions, unfinished links,
   AI grants and locally held CRM tokens are discarded. Reconnect CRM
   and AI apps. Revoke obsolete connections at the provider as well.
   Group roles and teams must be read again. Existing local assignments
   carry over only between local directories. Switching to local mode
   requires the explicit admin step above.

Disabled people stay disabled. For a reviewed reactivation, use the
same individual JSON format with the current target and `people enable`
in place of `people admin`, including dry run and checksum. Then grant
a role through the configured source.

To roll back, stop web and worker. Restore the earlier provider settings,
generate a fresh inventory, and review the reverse mapping against the
saved copy. Apply it in the same way. Sessions and grants stay revoked.
For a failed schema upgrade, use the matching pre-upgrade backup and
configuration in isolation. End restored sessions and grants before
allowing traffic.

## Local IAM revocation pilot

Only the isolated six-app test uses `IAM_PILOT_TOKEN`. It pins the IAM origin
alongside the issuer and client on an empty Hub. The pilot requires local
assignments and HTTPS on the same port at `hub.localhost`, `iam.localhost`
and `login.localhost`. Removing the token does not restore ordinary local
access.

Every five seconds the worker requests the active subjects for that issuer
from IAM. IAM can withdraw access. Granting it still requires a separate
Hub assignment. A disappearance or a new access revision clears the role,
teams, sessions and personal grants together. Bot credentials are independent.

When the check fails, the last successful result expires 15 minutes after
the check started. Browser sign-in and AI token refresh cannot extend it.
The next successful check reconciles changes even after a worker restart.
