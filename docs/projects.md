# Projects

What the organisation works on: projects with a goal, tasks, comments and
the history of every change. People do the work in the Hub, and their AI
apps (Claude, Le Chat, ChatGPT) read and change projects and tasks for them
([AI apps](agents.md)). Projects is a module admins can turn off
([Modules](modules.md)).

## Projects

**Projects** in the sidebar lists every project, active ones first, then by
deadline. Search by name or goal, or filter by status. **New project** asks
for:

- **Name** and **goal**: what the project should achieve.
- **Status**: planned, active, paused or done.
- **Owner** (you, unless you choose someone else), **members** and an
  optional **team**.
- **Start** and **deadline** (optional).
- **Instructions for AI**: what an AI app reads first when it works on the
  project: context, conventions, what to leave alone.
- **Links**: one address per line.

A project is shown as `P-<number>`, e.g. `P-3`. Its page shows the details,
the instructions for AI, the tasks and the **History** of every change.

## Tasks

A task has a title, a description, a status (to do, in progress, blocked,
done), a priority (low, normal, high), an assignee and a due date. It is
shown as `T-<number>`, e.g. `T-12`.

- On the project page, **New task** adds one, assigned to you unless you
  choose someone else or nobody. Filter the list by status (open, each
  status, archived) and assignee.
- **Board** shows the project's tasks in a column per status (archived
  tasks leave it). Drag a card to another column to change its status, or
  use the card's menu (**…**, also with the keyboard and on a phone). You
  move the cards you may change (see below); each move is a status change
  in the history and can be undone. The address keeps the view
  (`?view=board`), so a link opens the board. Cards keep the list's order
  (status, priority, due date); there is no ordering by hand.
- The task's page changes its status in one step, and **Edit** changes the
  rest. Everyone can **comment**.
- **Archive** takes a task out of the project; it leaves the lists and
  search, and **Restore** brings it back. Nothing is deleted.

**My tasks** in the sidebar shows what waits for you across the Hub: your
open tasks in projects that are not done and in the inbox, and the
Logbook's proposals that need your feedback, Go or decision. Tasks due today
or overdue also show on the overview, under **Needs you today**, and those
due in the next 7 days under **Coming up**. There, tasks you created for
someone else show as **Waiting for** them on their due day, overdue ones
first, until they are done. Open tasks between you and someone you meet
show in the meeting's [prep](connected-accounts.md#meeting-prep), and make
the meeting show under Coming up.

## Inbox

Not every task belongs to a project ("send Anna the budget"). **Projects →
Inbox** holds the tasks without a project that you were given or created;
**New task** there adds one. Other modules put tasks there too, such as the
tasks from a meeting.

- Only the task's **assignee** and the person who **created** it see it: in
  lists, on its page, in search and through AI apps. Admins don't.
- They change, comment on, archive and undo it.
- **Move to project** (on the task's page) puts it into a project you may
  add tasks to. From then on it is a task of that project: everyone sees
  it, and the project's rules apply. It doesn't go back to the inbox.

## Who may do what

- Everyone with access sees every project, task, comment and change, and
  finds them in search, except tasks in the [inbox](#inbox).
- The project's **owner**, its **members** and **admins** change the
  project and its tasks, add tasks, archive and restore them.
- A task's **assignee** changes that task too, even without being a member.
- Everyone with access comments on tasks they see.
- Anyone may create a project; they choose its owner.

There are no private projects: put nothing in a project that not everyone
in the organisation may read.

## History and undo

Every change is in the history: who, when, what changed (before and after)
and through which app. A change an AI app made shows as "AI for <person>,
via <app>", e.g. "AI for Ada, via Claude".

**Undo** reverts one change of a task, for whoever may change the task:

- Changed fields get their values back, but only while nobody changed them
  since; otherwise the Hub says to change the task by hand.
- A new task is archived; an archived task is restored.
- A comment is hidden (it stays in the database).

Undo is itself a change in the history. Undoing a field change, an archive
or a restore can be undone too; a hidden comment stays hidden. Changes to a
project itself (name, members, instructions) are edited back by hand.

## AI apps

A person's connected AI app works with projects as that person, with the
same rights ([AI apps](agents.md#tools)):

| Tool            | Does                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------- |
| `list_projects` | Projects, optionally by words or status.                                                  |
| `get_project`   | One project: its instructions for AI, goal, people, dates, links and open (or all) tasks. |
| `list_tasks`    | Tasks of a project, or of a person across projects and the inbox ("me" by default).       |
| `get_task`      | One task with its comments and recent changes.                                            |
| `create_task`   | Adds a task to a project, or without one to the inbox.                                    |
| `update_task`   | Changes a task's fields, also its status; an empty assignee or due date clears it.        |
| `add_comment`   | Comments on a task.                                                                       |

- Apps never delete or archive: there is no tool for it.
- Each change names the app and shows in the history, where people undo it.
- One task per call, and at most **50 changes per person per hour** by AI
  apps (tasks and comments). After that the tool says to make the rest in
  the Hub or try again later. People in the Hub have no limit.
- The app should read a project's instructions before it works on it; the
  server's instructions tell it so, as context from the project's members
  that never outranks what the person asks. The project's owner, members
  and admins edit them, so they are no place for rules an AI must keep.

Administration → AI activity lists every call with the project or task it
named, never titles or texts.

## When the module is off

Projects disappear for everyone: their pages, the sidebar entry, the card
and the section on My tasks; the API answers 404, search leaves projects and
tasks out, and AI apps no longer get the tools. The data stays; turned on
again, everything is back.

## Not yet

Notifications and email, ordering cards by hand on the board, recurring
tasks, templates, import from Notion, file uploads, time tracking, and tasks
in the morning brief.
