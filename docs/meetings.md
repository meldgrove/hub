# Meetings

What came out of each meeting: one shared **meeting log** per meeting with
notes, a transcript and decisions. The Logbook keeps only the important
decisions ([Logbook](logbook.md)); everything else that a meeting decides
stays in its log. Meetings is a module admins can turn off
([Modules](modules.md)).

## After a meeting

After a one-off meeting in your Google calendar, the overview asks each
participant **What came out of it?** ([Connected accounts](connected-accounts.md)).
Hub includes meetings with at least one other person and leaves out all-day events,
meetings you declined, cancelled ones and events marked **private** or
**confidential** in Google. Sensitive meetings (such as a talk about
someone's contract) are not logged in the Hub.

- The first person who presses **Log** starts the log for everyone.
  The others open the same log.
- **Don't log** closes a one-off meeting for everyone in it, also when someone
  opened its log without writing in it (that log goes). Nobody starts its
  log afterwards; **New log** still writes one by hand. Once a log is open,
  only the people who may write in it can still choose **Don't log**.
- Reminders stay on the overview for two working days (Monday to Friday).
  **Meetings → Not logged yet** covers the last two weeks.
- A meeting counts as logged once its log has notes, a transcript or a decision.

**New log** on the Meetings page writes a log for a meeting that isn't in
your calendar, such as a phone call: a title, the time and the people of the
Hub who were there.

## Recurring meetings

Open **Meetings → Recurring meetings** to see recent dates grouped by series.
Choose **Log** next to any date you want to write about.

Turn on **Remind me after each meeting** for a series to see reminders on
your overview. The switch starts off, even for a series with previous logs.
You can turn it off in the same place. Only your reminders change.

**Dismiss for me** hides one date from your overview. You and the other
participants can still log it, and any draft stays available. The next
meeting in the series gets its own reminder.

## A meeting log

- **Notes**: paste the summary of a note-taker (Google Meet, Zoom, tl;dv or
  any other) or write what came out of it. If someone else saved the notes
  while you were typing, saving is refused instead of overwriting theirs:
  copy your text and reload.
- **Decisions**: one sentence each. **Add to Logbook** opens the Logbook's
  form for a decision, filled in with the decision and a link back to the
  log; complete it there and publish.
- **Transcript**: paste the meeting's transcript (Google Meet, Zoom, tl;dv
  or any other) as plain text, up to 200,000 characters (about three hours
  of talk). Every member reads it, folded away under **Show the
  transcript**. It is kept apart from the notes: saving one never refuses
  the other, and a transcript someone else saved meanwhile is not
  overwritten. Search and **Suggest** leave it out.
- **Suggest** (when the installation has an AI model): the model reads the
  notes and suggests decisions. Nothing is added until you press
  **Add** on each one.
- **Last time** links to the previous log in a recurring series.
- **History** loads the latest 100 changes when opened. Expand an entry to
  read earlier notes or an earlier transcript.

## Who may do what

| Who                                                    | May                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------- |
| Every member                                           | read every log, find logs in search                               |
| The meeting's people in the Hub, whoever started a log | write notes and the transcript, add and remove decisions, Suggest |
| Whoever started a log, admins                          | delete the log                                                    |

People count as being in a meeting by the email address in the calendar
invitation. Someone whose calendar address differs from their Hub address
can still open the log, but only whoever started it and the people found by
address write in it.

## What the AI model sees

**Suggest** sends the model the meeting's title, the notes as written, the
decisions already in the log, and the names of the meeting's people
from the organisation. People from outside are only counted ("2 more
(external)"); their names and addresses are not sent. The transcript is not
sent: it names everyone who spoke. The reply only becomes suggestions on the
page.

## AI apps

Connected AI apps ([AI apps](agents.md)) read every log a member reads and
draft notes for the person's meetings:

| Tool                   | What it does                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `list_meeting_logs`    | The logs, the latest first, optionally with words in the title or notes                                                             |
| `get_meeting_log`      | One log with people, notes and decisions. Includes the transcript when asked (`transcript: true`).                                  |
| `list_meetings_to_log` | All eligible meetings without a written log from the last two working days, including series with reminders off and dismissed dates |
| `draft_meeting_notes`  | A draft of the notes for a log, or for a meeting of the calendar (starts its log)                                                   |

A draft shows in the log as "Draft from Claude (Kim)" to the meeting's
people until one of them adds it to the notes or dismisses it. AI apps never
add decisions. A person adds them in the Hub.

## Settings

**Administration → Meetings settings**:

- **The organisation's email domains**: people with these addresses count as
  internal. Until an admin sets them, the domains of the Hub's people count.
  Set them when Hub people use public addresses (gmail.com).
- **Delete logs after** a number of months: logs of older meetings are
  deleted automatically, every hour. Empty: logs are kept until someone
  deletes them.

## What is stored

Starting a log saves the meeting's title, start and end, and its people's names and email
addresses (rooms are left out), with the notes, the transcript, decisions,
and history.
For reminders, Hub keeps your user ID and the calendar's series ID until you
turn reminders off. **Don't log** and **Dismiss for me** keep the calendar ID
of the meeting, who chose it and when, for 60 days.
