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
- It reads when the person opens the overview and stores none of it: no
  meetings, guests, descriptions, emails or tasks. It stores the tokens, encrypted with
  `ENCRYPTION_KEY`, and the account's name. The
  [morning brief](morning-brief.md) keeps what the AI model wrote, 30 days.
  [Meetings](meetings.md) keeps a meeting's title, times and people (names
  and email addresses) once someone writes its log.
- **Disconnect** deletes the tokens and asks Google or Notion to end the
  Hub's access. If that request fails, the tokens are deleted anyway; people
  can also remove the Hub in their Google account or under Settings →
  Connections in Notion.
- When Google or Notion ends the access (password change, removed in the
  account), the overview asks the person to connect again.

## What the overview reads

| Part             | Source                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today's meetings | The person's main Google calendar, today in their time zone; without events they declined, working locations, out of office, focus time and birthdays.                                                                                                                                                                                                                                               |
| Meetings to log  | The same calendar, the last two working days: meetings that ended, with at least one other person; without all-day, private and confidential events and those they declined ([Meetings](meetings.md)).                                                                                                                                                                                               |
| Important emails | Gmail: unread, from the last day, not in Promotions, Social, Updates or Forums; without mailing lists, newsletters and automatic messages. For people who use the [morning brief](morning-brief.md#important-emails), the AI model picks the important ones and says why; for everyone else, Gmail's own "important" marker decides. Sender, subject and Gmail's short preview only, never the text. |
| Coming meetings  | The same calendar, the next 7 days from tomorrow: the events the person has not answered yet, and those with open Projects tasks between them and someone invited (Coming up).                                                                                                                                                                                                                       |
| Meeting prep     | The same calendar, one event when its prep is shown: its title, description and the addresses of the people invited (below).                                                                                                                                                                                                                                                                         |
| Notion tasks     | Notion: in every database of the type Tasks the person shared with the Hub, the pages assigned to them whose status is not in the Complete group. The overview shows those due in the next 7 days and overdue; My tasks shows all of them.                                                                                                                                                           |

## Meeting prep

Every meeting with others shows **Prepared for you**: in today's Meetings
the next one is open and the others say in one line what is there; in
Coming up it opens on a click.

- **Who is coming**: Hub people with their teams; everyone else only by the
  domain of their address ("2 people from example.org").
- **Open between you**: open [Projects](projects.md) tasks that one of you
  gave the other.
- **Decisions** and **Handbook pages**: at most 3 of each that clearly belong
  to the meeting: the description names them (`LB-12`), they contain every
  word of the title, or the search finds them both by words and by meaning
  in the title and description. Only what the person may read.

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
