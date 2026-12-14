# Meetings

What came out of each meeting: one shared **meeting log** per meeting with
notes, a transcript and decisions. The Logbook keeps only the important
decisions ([Logbook](logbook.md)); everything else that a meeting decides
stays in its log. Meetings is a module admins can turn off
([Modules](modules.md)).

## After a meeting

When a meeting in your Google calendar ends, the overview asks **What came
out of it?** ([Connected accounts](connected-accounts.md)). It asks about
meetings with at least one other person; it leaves out all-day events,
meetings you declined, cancelled ones and events marked **private** or
**confidential** in Google. Sensitive meetings (such as a talk about
someone's contract) are not logged in the Hub.

- Everyone in the meeting who uses the Hub is asked. The first one who
  presses **Log** starts the log for everyone; the others open the same log.
- **Don't log** closes the meeting for everyone in it, also when someone
  opened its log without writing in it (that log goes). Nobody starts its
  log afterwards; **New log** still writes one by hand. Once a log is open,
  only the people who may write in it can still choose **Don't log**.
- A meeting waits on the overview for two working days (Monday to Friday).
  After that, **Meetings** in the sidebar still offers it for two weeks
  under **Not logged yet**.
- A meeting counts as logged once its log has notes, a transcript or a decision.

**New log** on the Meetings page writes a log for a meeting that isn't in
your calendar, such as a phone call: a title, the time and the people of the
Hub who were there.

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
- **History**: every change, with the notes and the transcript before and
  after.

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

| Tool                   | What it does                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `list_meeting_logs`    | The logs, the latest first, optionally with words in the title or notes                            |
| `get_meeting_log`      | One log with people, notes and decisions. Includes the transcript when asked (`transcript: true`). |
| `list_meetings_to_log` | The person's meetings of the last two working days that wait for their log                         |
| `draft_meeting_notes`  | A draft of the notes for a log, or for a meeting of the calendar (starts its log)                  |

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

Nothing from the calendar is stored until someone logs a meeting. A log
keeps the meeting's title, start and end, and its people's names and email
addresses (rooms are left out), with the notes, the transcript, decisions,
and history.
"Don't log" keeps only the meeting's calendar ID and who said so, for 60 days.
