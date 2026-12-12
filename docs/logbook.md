# Logbook

The Logbook (German: Logbuch) records what happens and what was decided:
updates, decisions and learnings, and proposals that people decide together
in a consent process. Everyone with access to the Hub reads every entry.

| Type         | What it is                                                         |
| ------------ | ------------------------------------------------------------------ |
| **Update**   | News from a team: progress, a launch, a change of plan, a result   |
| **Decision** | Something that was decided and now applies                         |
| **Learning** | Something a team learned: from a retrospective, an experiment, ... |

- **Log something** publishes right away. A logged decision documents a
  decision made elsewhere (in a meeting, within someone's role). Small
  decisions of a meeting stay in its [meeting log](meetings.md); **Add to
  Logbook** there opens this form with the decision and a link to the log.
- **New proposal** starts the consent process below. It ends in a decision,
  a rejection or a withdrawal.

Each entry belongs to one team (the author's; admins may pick any active
team) and may name affected teams, tags, links and related entries. Entries
are shown as `LB-<number>`.

**Impact**: Small (the own team), Medium (other teams should know), Large
(everyone should read it). Large entries are "Must read": pinned to the top
of the timeline for 14 days. New decisions of any
impact can appear in the [morning brief](morning-brief.md). If a person
includes the Logbook, the AI model receives the title, summary, impact and
team of each new decision.

Every form that writes content, reasons and notes included, asks to
confirm it holds no personal data: the Logbook keeps everything, and nothing
is ever deleted (database triggers refuse it). Only a draft that was never
submitted can be discarded. An entry's history lists every recorded event,
such as a replaced consent giver, with the people and the reason.

## Roles

| Role            | Who                                 | Can do                                                                                                      |
| --------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Proposer        | Whoever starts the proposal         | New versions, choose people, extend deadlines, start the objection round, answer questions, withdraw        |
| Decider         | One person, by default the proposer | Publish the decision once the criteria are met, or reject                                                   |
| Consent givers  | One-way proposals only              | Give a Go, or raise an objection that blocks                                                                |
| Feedback givers | Chosen by the proposer              | Asked for feedback; their objections don't block                                                            |
| Everyone        | Everyone with access                | Read, ask questions, give feedback, raise objections that don't block                                       |
| Admins          | `role = admin`                      | Tags and default periods; replace a consent giver or change the decider in a running process, with a reason |

## Phases

```text
draft ──▶ feedback ──▶ objection round ──▶ decided
            │                 │
            ├── reject ──▶ rejected ◀── reject ──┤
            └── withdraw ─▶ withdrawn ◀ withdraw ┘
```

1. **Draft**: only the proposer sees it.
2. **Feedback**: questions and feedback; each change of the proposal is a
   new version with a change note.
3. **Objection round**: "Is it safe enough to try?" Go or objection with a
   reason. The proposer starts it; the objector marks an objection resolved.
4. **Decided**: the decider publishes the decision text and the rationale.
   For a two-way decision with open objections, the decider says how they
   were addressed.

|                        | Two-way                                                           | One-way                                                                     |
| ---------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Consent givers         | None                                                              | At least one                                                                |
| Objections             | Must be addressed, never block                                    | Objections of consent givers block                                          |
| Default periods        | Feedback 2, objections 1 working day                              | Feedback 5, objections 3 working days                                       |
| Minimum periods        | 1 working day each                                                | 5 and 3 working days                                                        |
| Objection round starts | After the feedback deadline, or once everyone asked gave feedback | After the feedback deadline                                                 |
| Ready to decide        | Objection deadline passed, or everyone asked answered             | Every consent giver gave a Go on the current version; no blocking objection |

A new version of a one-way proposal resets every Go. Working days are Monday
to Friday; a deadline ends at 23:59 on its date in the Logbook's time zone
(Administration → Logbook settings, with the default periods). The worker
keeps "ready since" of proposals in the objection round current as deadlines
pass (every 5 minutes).

## After a decision

- A decision is never edited; its decider, its author or an admin adds an
  **addendum**. Updates and learnings stay editable by their author; every
  edit is a revision with a diff in the history.
- A newer decision can **replace** an older one, which is then marked as
  replaced. A one-way decision is only replaced through a one-way proposal.
- On its **review date**, a decision becomes a task for its decider and
  author until one of them adds an addendum on or after that date, or the
  decision is replaced.

## My tasks

What waits for each person: drafts to submit, feedback and Gos requested,
questions to answer, objection rounds to start, decisions to take, reviews.
The Hub sends no notifications for the Logbook (no Slack, no email).
