# Connected accounts

Each person connects their own Google and Notion accounts in **My settings →
Connected accounts** (or from the overview). The overview then shows their
meetings, each meeting with others [prepared](#meeting-prep), under **Needs
you today** their important emails and the Notion tasks that are due today
or overdue, and under **Coming up** the Notion tasks due in the next 7 days
and the meetings that need them. **My tasks** lists all their open Notion
tasks.

- The Hub only reads, and only for the person who connected the account.
  Nobody else, admins included, sees what it reads.
- It reads while the overview is open. It stores no meeting or email
  content or tasks. It stores the tokens, encrypted with
  `ENCRYPTION_KEY`, and the account's name. The
  [morning brief](morning-brief.md) keeps the AI text, links, meeting end
  times and email arrival times for 30 days.
  [Meetings](meetings.md) keeps a meeting's title, times and people (names
  and email addresses) once someone writes its log.
- **Disconnect** deletes the tokens and asks Google or Notion to end the
  Hub's access. If that request fails, the tokens are deleted anyway; people
  can also remove the Hub in their Google account or under Settings →
  Connections in Notion.
- When Google or Notion ends the access (password change, removed in the
  account), the overview asks the person to connect again.

## Important emails

**Needs you today** shows one row per Gmail conversation, with the newest
matching unread message in your inbox. Read or archive the conversation
in Gmail to remove it. Hub checks again when you return to the Overview
tab and every 30 seconds while it shows emails.

Choose **Dismiss** in **Needs you today** or the morning brief to hide a
conversation in both places and leave Gmail unchanged. This works across
your devices. A new important reply can bring the conversation back to
**Needs you today**. The old brief point stays hidden.

Hub saves a hash of the conversation ID and the time of the message you
dismissed with your Google connection. Disconnecting clears these choices.

## Open time on Overview

On a Monday with no meetings and nothing waiting for you, **Frame it**
reveals a dated landscape. The print contains no account or event details.
Use **Back to Monday** to put it away. Upcoming work stays visible.

**Meetings** shows ongoing, upcoming and all-day events. Timed meetings
disappear when they end, even if you leave Overview open. You can still
[log a finished meeting](meetings.md).

Hub checks today's calendar for changes every two minutes.
If a change frees at least 15 minutes and leaves an uninterrupted hour
or more, Overview shows the longest such stretch. **See before** shows
the times that were booked. The comparison uses only complete reads from
this visit. A failed or partial read resets it.

## Calm mode

Click the tree in the header or press **C** to turn **Calm mode** on or
off. It starts immediately and stays on as you move around Hub. The
shortcut pauses while you type or use a menu or dialog. You can turn
single-letter shortcuts off in **My settings**.

The sidebar folds away. Use the sidebar button or **Ctrl+B** (**⌘B** on
Mac) to open it for this page. Search still works with **Ctrl+K** or
**⌘K**. Turning Calm mode off restores your usual layout.

- **Overview** and **My tasks** show the next timed meeting today and work
  due today or overdue. **Show everything** brings back later and undated
  work, including Handbook reviews, on this page.
- A meeting log keeps notes and decisions in view. A Logbook entry keeps
  the text and any response you need to give. A Handbook page keeps the
  article. **Show details** brings back the extra information.

Use the arrow beside the tree to add a private reminder or set a timer.
Choose **25 min**, **60 min** or an end time five minutes before your
next meeting. Hub offers times that fit. An earlier meeting can shorten
a running timer, even on another page. Moving or cancelling a meeting
never extends it. Without a calendar, fixed timers still work. Without
a timer, Calm mode stays on until you turn it off, even during meetings.
Your notifications and calendar stay as they are.

This tab remembers the mode and the timer across reloads. Turning the
mode off, reaching the end time or signing out clears both. The reminder
stays in memory and also clears on reload. It never goes to the server.

## Switch apps

A superadmin [connects the app switcher](app-switching.md) for the installation. This works independently of connected accounts and grants no record access.

## CRM contact lookup

The Hub also supports a personal connection to one Meldgrove
CRM installation. It is off by default, including on upgrade. Neither
ordinary search nor the overview needs a working CRM.

1. Set the Hub's `APP_URL` and the CRM's `HUB_ORIGIN` to the same HTTPS
   origin, e.g. `https://hub.example.org`. Set the Hub's `CRM_ORIGIN` to
   the CRM's HTTPS origin, e.g. `https://crm.example.org`. Use no path,
   query, credentials or fragment. Both servers must trust the TLS certificates.
   CRM registers the exact callback `<APP_URL>/api/v1/connections/crm/callback`.
2. Turn on **Connected accounts** under **Administration → Modules**.
   A superadmin then allows connections under **Administration → CRM contacts**.
   A separate switch lets them approve [AI apps](agents.md#crm-contacts).
   Both switches start off. The operator command uses the same superadmin,
   settings and audit checks. Choose `off`, `people` or `people-and-ai`.

   ```sh
   docker compose exec -T web node apps/server/dist/cli.mjs connections crm people --as superadmin@example.org
   ```

3. In **My settings → Connected accounts**, choose **Connect** for CRM.
   Sign in to CRM and grant contact lookup. Check the CRM account and
   origin on return to the Hub, then confirm within five minutes.
4. Choose **Search CRM** there or **CRM contacts** on the overview.
   Submit a first or last name. CRM checks permissions for every request.
   The Hub shows up to ten names and links, held only on this screen.
   The Hub sends no ordinary Hub search terms to CRM and keeps contacts
   out of the index, embeddings, brief, activity log and bot API.

The Hub uses the public OAuth client `meldgrove-hub`, authorization code
with PKCE S256 and the scope `contacts:lookup`. **Connect with follow-ups**
adds `follow-ups:manage` with explicit approval. One-use state is
bound to the initiating Hub session, connection and installation. Access
and rotating refresh tokens are encrypted with `ENCRYPTION_KEY`. The Hub
stores the CRM account ID and display name. It refuses redirects and sets
a two-second deadline on CRM lookups. A rate limit asks the person to wait.
A denied or expired grant may require connecting again.

Lookup requires a current Hub role. With groups from sign-in, the maximum
age is seven days. With Keycloak sync, it is two sync intervals plus five
minutes.
Turning off lookup, changing either origin or replacing the connection
invalidates earlier permissions. **Disconnect** deletes the local tokens
first and asks CRM to revoke the grant. If CRM is offline, access can also
be revoked in CRM's security settings.

### CRM follow-ups

Under **My settings → Connected accounts**, choose **Connect with follow-ups**.
Review the permissions in CRM and confirm the account in Hub. Reconnecting
replaces your previous connection and resets any AI approvals. Contact-only
connections keep their existing permissions.

**My tasks** shows one next action per contact, organization or deal you own.
**Overview** shows those due today or overdue, using your CRM time zone.
Use **Reschedule** or **Done** to update CRM directly. Viewers can only read.
Open the record in CRM to set the next action or turn on the optional morning
bell reminder. Ownership changes move the follow-up with the record.

Hub reads these actions on demand. It keeps them out of shared search, AI
apps and the morning brief. If you have an older CRM without follow-ups,
use **Connect** for contact lookup.

## What the overview reads

| Part             | Source                                                                                                                                                                                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today's meetings | The person's main Google calendar, today in their time zone; without events they declined, working locations, out of office, focus time and birthdays.                                                                                                                                                                           |
| Meetings to log  | The same calendar, the last two working days: meetings that ended, with at least one other person; without all-day, private and confidential events and those they declined. Recurring meetings appear only for series the person selects ([Meetings](meetings.md)).                                                             |
| Important emails | Unread Gmail inbox messages from the last day, excluding Promotions, Social, Updates, Forums, mailing lists, newsletters and automatic messages. With Gmail in your [morning brief](morning-brief.md#important-emails), AI picks emails using sender, subject and optional previews. Otherwise Gmail’s important marker decides. |
| Coming meetings  | Unanswered invitations on the same calendar for the next 7 days from tomorrow (Coming up).                                                                                                                                                                                                                                       |
| Meeting prep     | The same calendar, one event when its prep is shown: its title, description and the addresses of the people invited (below).                                                                                                                                                                                                     |
| Notion tasks     | Notion: in every database of the type Tasks the person shared with the Hub, the pages assigned to them whose status is not in the Complete group. The overview shows those due in the next 7 days and overdue; My tasks shows all of them.                                                                                       |

## Meeting prep

Every meeting with others shows **Prepared for you**: in today's Meetings
the next one is open and the others say in one line what is there; in
Coming up it opens on a click.

- **Who is coming**: Hub people with their teams; everyone else only by the
  domain of their address ("2 people from example.org").
- **Handbook pages** appear when the invitation links to them or their
  title contains the meeting title as a phrase with at least two meaningful
  words. For example, “Budget review” can bring up “Budget review checklist”.
- **Decisions** appear when the invitation names them (`LB-12`), they
  contain every word of the meeting title, or the search finds them both
  by words and by meaning in the title and description.

Hub shows up to three readable pages and three readable decisions.

The Hub reads the event from Google when the prep is shown and keeps
nothing of it: the addresses and the description are not stored or logged,
and nothing goes to the AI model. With
[search by meaning](configuration.md), the title and the start of the
description go to the embedding service, like any search. The calendar
permission people already gave covers it.

## Set up Google (once, by an admin)

An OAuth client in Google Cloud, for people of your Google Workspace:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a
   project (or pick one), and enable the **Gmail API** and the **Google
   Calendar API**.
2. **Google Auth Platform → Get started** (later under **Branding** and
   **Audience**): the app name (e.g. Hub), a support address, **Audience**
   **Internal**, so only your organisation's accounts can connect and Google
   needs no review, and a contact address. Internal needs a project in your
   organisation, not under "No organization".
3. **Data access → Add or remove scopes → Manually add scopes**:
   `https://www.googleapis.com/auth/gmail.readonly` and
   `https://www.googleapis.com/auth/calendar.events.readonly`, then **Save**.
4. **Clients → Create client**: type **Web application**, authorised redirect
   URI `https://<your hub>/api/v1/connections/google/callback`. Google shows
   the secret only now: copy it before you close the window.
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the client's ID and
   secret, and restart the Hub. With GitHub Actions deploys
   ([deployment.md](deployment.md)): the variable `GOOGLE_CLIENT_ID` and the
   secret `GOOGLE_CLIENT_SECRET` in the environment `production`, then run
   the Deploy workflow.

## Set up Notion (once, by an admin)

A connection with OAuth for your organisation's workspace (Notion reviews
only connections listed in its marketplace):

1. In Notion's developer portal,
   [app.notion.com/developers/connections](https://app.notion.com/developers/connections),
   **New connection**: a name (e.g. Hub), **Authentication method** **OAuth**,
   the redirect URI `https://<your hub>/api/v1/connections/notion/callback`,
   **Installable in** **Or select 1 or more workspaces** with only your
   organisation's workspace (**Any workspace** would let every Notion
   workspace connect; it cannot be changed later), then **Create
   connection**.
2. **Configuration** tab, capabilities: **Read content** and **User
   information without email addresses**. Nothing else.
3. Set `NOTION_CLIENT_ID` and `NOTION_CLIENT_SECRET` to its OAuth client ID
   and secret, and restart the Hub. With GitHub Actions deploys: the variable
   `NOTION_CLIENT_ID` and the secret `NOTION_CLIENT_SECRET` in the environment
   `production`, then run the Deploy workflow.

When people connect, Notion asks which pages the Hub may read: they pick the
pages that contain their task databases. Only databases of the type **Tasks**
count (in Notion: the database's settings → Turn into tasks). The overview
tells people when it finds none.
