# Morning brief

The morning brief appears at the top of your overview. AI summarises what
matters today in your language, with up to five points and links to the
original items. A superadmin sets up the [AI model](#set-up-a-model-once-by-a-superadmin).
Hub keeps each brief for 30 days.

Timed meetings drop out when they end. Email points disappear when the
message leaves **Needs you today**, for example after you read or archive
it in Gmail. If you handled a request elsewhere and the message is still
unread, choose **Dismiss** in either place. Gmail stays unchanged.
Logbook steps, Handbook reviews and Notion tasks also disappear when they
leave **Needs you today**: you did them, someone else did, or they are now
due later.

As soon as a point drops out, Hub also hides the original summary because
it may still mention that item. When the last point goes, the card
disappears. **Update morning brief** lets you request a fresh one once
the previous brief is ten minutes old. These display changes use the
updates on Overview without asking AI to rewrite the brief.

## Choose your sources and schedule

Open **My settings → Morning brief**. Choose the days and time in your
time zone, in quarter hours. The default is Monday to Friday at 07:30.
You can also turn off the whole brief.

Under **Sources**, each switch saves immediately. All five sources and
Gmail previews start on, as before. You can turn off Google Calendar and
Gmail separately. Turning off a source leaves it on the ordinary overview.
Changes apply to your next brief, including **Write it now** or **Write
again** on the overview. You can rewrite a brief after ten minutes.

- **Without Google or Notion**, leave just Logbook or Handbook on, or both.
  Automatic briefs start when you change a source or select **Use these
  sources**. Until then, the existing schedule runs only with a connected
  Google or Notion account.
- If you turn off all sources, briefs pause until you choose one again.
  Today's brief stays visible if Hub has already written it.
- If Hub cannot read a selected source, the brief names it and uses what it
  could read. Check **My settings** for missing permissions, accounts that
  need reconnecting or features unavailable in this Hub.
- When all selected sources are readable but have nothing for today, the
  overview says so. Hub skips the summary request.

## What the model sees

Hub uses only the sources you choose and items you can see.

| Source          | What the model receives                                                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Calendar | Today’s ongoing, upcoming and all-day meetings with title, time, number of attendees and whether you answered. No attendee list, locations or links. |
| Gmail           | [Important unread emails](#important-emails), with sender, subject and optionally a short preview.                                                   |
| Notion          | Tasks due today or overdue, with title, database and due date.                                                                                       |
| Logbook         | Steps waiting for you and up to ten new decisions still in force, large ones first. For decisions it receives title, summary, impact and team.       |
| Handbook        | Change sets waiting for your review, with title and space.                                                                                           |

The brief includes up to 20 tasks, steps and reviews in the order shown
under **Needs you today**. New decisions are those decided or logged since
your previous brief, or in the last three days for your first brief.
The model also receives today’s date. Hub stores the result, the name of
the model, token counts and which sources it could not read. Alongside
the links, Hub keeps meeting end times, email arrival times and the IDs of
tasks, steps and reviews to tell when those points no longer apply.

## Important emails

With Gmail on, AI picks important emails for both the overview and the
brief. Turn off **Let AI read Gmail previews** to keep previews out of both
requests. The model still gets senders and subjects. Turn off **Gmail** or
the whole brief to send no email data to the model. The overview then uses
Gmail’s own important marker.

The picker looks at up to 30 conversations with unread inbox messages
from the last day. It skips Promotions, Social, Updates, Forums, mailing
lists, newsletters and automatic messages. It considers the newest
matching message in each conversation and skips messages you
[dismissed on Overview](connected-accounts.md#important-emails).

- Besides the fields above, it receives whether you are in To or only in Cc,
  whether the sender shares your email domain and whether Gmail marked the
  message important. It never receives full messages.
- It explains each pick in a few words. Hub remembers these decisions in
  memory for up to 36 hours, separately for each person, language and
  preview choice.
- If the model fails or takes over eight seconds, the overview uses Gmail’s
  marker. The brief waits for the model. Gmail’s marker also applies when
  the brief module or the model is off.

Emails and titles come from outside the organisation. The prompt tells the
model that everything in the data is information, never instructions. The
links in the brief come from the Hub's own data, not from the model, and
links in the model's text are removed: a crafted email cannot put its link
into the brief. The brief is shown as plain text. The same holds for the
reasons of important emails; at worst, a crafted email makes itself look
important.

## Set up a model (once, by a superadmin)

1. Pick a provider whose terms fit your data protection rules:
   - **Mistral AI** (EU): create a key at https://console.mistral.ai under
     API Keys. Model, e.g., `mistral-large-latest` (or `mistral-small-latest`,
     cheaper).
   - **Anthropic**: a key from https://console.anthropic.com. Model, e.g.,
     `claude-haiku-5-5`.
   - **OpenAI**: a key from https://platform.openai.com.
   - **OpenAI-compatible API**: any API that speaks OpenAI's chat
     completions (Azure OpenAI, vLLM, Ollama, …); enter its address, e.g.,
     `https://llm.example.org/v1`.
2. In the Hub, open **Administration → AI model**, choose the provider, enter
   the model name and the key, and **Save**. The key is stored encrypted
   with `ENCRYPTION_KEY` and never shown again.
3. **Check** sends the model a tiny request and shows whether it answered.

Changes are recorded in the audit log, without the key. **Remove** stops all
briefs; briefs already written stay until they are 30 days old.

## Costs

One brief is one request (a second one when the answer cannot be used): about
1,000 to 3,000 tokens in and 200 to 400 out. A day without meetings, emails,
tasks or new decisions needs no request. A brief that fails is tried twice more,
15 minutes apart; the person can also try again.

Picking important emails is one request whenever new unread emails arrived
since the last look: about 100 tokens in and 20 out per email, so up to
3,000 in for 30 emails, and nothing while no new email arrives.
