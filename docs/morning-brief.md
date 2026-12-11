# Morning brief

At the top of the overview, each person gets a short summary of their day,
written by an AI model: what matters most today, and up to five points
(meetings to prepare, emails that need an answer, tasks that are due, new
decisions), each with a link to the item.

- An admin sets up one model for the installation under **Administration →
  AI model**. Without one, nobody gets a brief, and the overview and My
  settings do not show it.
- Each person sets the time (quarter hours, in their time zone) and the days
  under **My settings → Morning brief**, or turns it off. The default:
  Monday to Friday, 07:30.
- The worker writes the brief from that time on, for people who connected
  Google or Notion. The overview also has a **Write it now** button (and
  **Write again**, at most every ten minutes).
- The brief is in the person's language (English or German, with "du").
- Briefs are kept 30 days, then deleted.

## What the model sees

Only what the person sees in the Hub, and only for the person the brief is for:

| Source    | What the model gets                                                                                                                                                                                                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meetings  | Title, time, number of people, whether the person answered. No attendee names or addresses, no locations or links.                                                                                                                                                                           |
| Emails    | The [important emails](#important-emails): sender, subject and Gmail's preview. Never the text.                                                                                                                                                                                              |
| Waiting   | What **Needs you today** on the overview shows, without emails: Logbook steps waiting for the person, Handbook change sets to review, and Projects and Notion tasks due today or overdue, at most 20. What it is, title, project, space or Notion database, due date, whether it is overdue. |
| Decisions | From the [Logbook](logbook.md): decisions decided or logged since the person's last brief (the last three days before the first one), still in force, large ones first, at most 10. Title, summary, impact and owning team.                                                                  |

It also gets today's date. It does not get the person's name or email
address. The Hub stores what the model wrote (the summary and the points),
which model wrote it and how many tokens it used; never what it read.

## Important emails

For people who use the brief, the same model also picks the important emails
on their overview. Gmail's own "important" marker misses many, so the model
looks at all unread emails of the last day (up to 30), without the
Promotions, Social, Updates and Forums tabs, mailing lists, newsletters and
automatic messages.

- It gets each email's sender, subject and Gmail's preview, never the text,
  and whether the person is in To or only in Cc, whether the sender has the
  person's email domain, and whether Gmail marked it important.
- It answers which emails matter and why, in a few words ("Asks you to sign
  the contract by Friday"); the overview shows that line instead of the
  preview. When unsure, it picks the email.
- Each email is judged once. The Hub keeps the verdicts in memory, at most
  36 hours, and stores nothing of the emails; after a restart, the model is
  asked again.
- When the model fails, or takes longer than eight seconds on the overview,
  the overview shows the emails Gmail marked important; the answer still
  counts for the next look. The brief waits for the model.
- People who turn the brief off, and everyone while the brief or the AI
  model is off, see Gmail's marker; the model reads none of their emails.

Emails and titles come from outside the organisation. The prompt tells the
model that everything in the data is information, never instructions. The
links in the brief come from the Hub's own data, not from the model, and
links in the model's text are removed: a crafted email cannot put its link
into the brief. The brief is shown as plain text. The same holds for the
reasons of important emails; at worst, a crafted email makes itself look
important.

## Set up a model (once, by an admin)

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
