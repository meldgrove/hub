# Identity and access

People sign in through one OpenID Connect provider. Their groups there
decide their role and their teams; the Hub never edits either.

## Roles

| Role   | May                                                                            |
| ------ | ------------------------------------------------------------------------------ |
| Member | Use the Hub: the overview, search with people and teams, their own settings.   |
| Admin  | Also: see everyone's access, check and sync the directory, read the audit log. |

Each role has a group (`GROUP_MEMBERS`, `GROUP_ADMINS`). Members of a group
and of its subgroups get its role; a person in both gets admin. Someone in
neither cannot sign in.

Addresses in `ADMIN_EMAILS` are always admins, whatever their groups: use it
for the first sign-in and as the way back in.

The Hub keeps an entry for each of these addresses before anyone signs in.
Such an entry goes only to a sign-in whose provider verified the address
(the `email_verified` claim), so nobody can take it over by typing that
address into their own profile. In Keycloak, turn on **Email verified** for
the person (Users → the person → Details) unless the realm verifies
addresses itself. Microsoft Entra ID sends no `email_verified`: there, give
admins their role through `GROUP_ADMINS` and leave `ADMIN_EMAILS` empty.

Admins open the **Administration** with the shield at the right of the
header. It has its own sidebar (Access, AI model, Modules, the modules'
settings, AI activity, the audit log); the cross at the right of its header
leads back to the page they came from. Everyone else sees "not found" at
its addresses (`/admin/…`).

## Teams

Teams are the direct subgroups of `GROUP_TEAMS` (default `/teams`): with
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

The Hub trusts the provider's email address and groups. Use the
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

Without it, a session at the Hub ends when it expires (after at most a week
without use) or when the person signs out of the Hub.

## Keycloak (`DIRECTORY=keycloak`)

The Hub reads the role groups and the teams through the Keycloak Admin API:
every `DIRECTORY_SYNC_MINUTES` (default 15) for everyone, and at each sign-in
for the person signing in. Everyone in the groups can be found in the
search right away, before their first sign-in; someone removed from the
groups loses access at the next sync or sign-in.

1. Create the groups, e.g. `/hub` (everyone who may use the Hub),
   `/hub-admins` and `/teams` with one subgroup per team, and set the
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

Admins can check the connection and start a sync on the **Access** page.
When the Admin API cannot be reached at a sign-in, the person keeps the role
they had; someone the Hub does not know yet cannot sign in. Each sync removes
the role of everyone outside the role groups except `ADMIN_EMAILS`, also
roles from sign-ins under an earlier `DIRECTORY=oidc`. A sync that finds
nobody leaves only `ADMIN_EMAILS` with access. A missing group fails the sync
instead and changes nothing.

The sync matches people by their Keycloak user ID first. An email address
only claims a Hub account that no other Keycloak user is bound to, and one
that nobody is bound to yet (such as an `ADMIN_EMAILS` entry) only when
Keycloak marks the address as verified. Otherwise the sync skips the person
and the Access page shows how many it skipped.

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
