# Modules

The Hub is built from modules. Admins turn off the ones their organisation
does not use under **Administration → Modules**; everyone else simply no
longer sees them.

| Module             | What it adds                                                                                                                                                                | Needs              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Connected accounts | Each person connects their own Google and Notion accounts: today's meetings, important emails and open tasks on the overview ([Connected accounts](connected-accounts.md)). |                    |
| Morning brief      | A short summary of each person's day at the top of the overview, written by the AI model ([Morning brief](morning-brief.md)).                                               | Connected accounts |
| Logbook            | Updates, decisions and learnings, and proposals decided by consent; important decisions on the overview ([Logbook](logbook.md)).                                            |                    |

The overview, people and teams, search, AI apps ([AI apps](agents.md)), My
settings and the administration are always on.

## Turning a module off

- It disappears for everyone: its pages answer "not found", its sidebar
  entries, overview cards and settings go, and its API answers 404.
- Its scheduled work stops (the briefs, the Logbook's deadlines).
- Search leaves out its documents (Logbook entries), also for AI apps.
- Its data stays: entries, briefs, connected accounts and their access
  stay in the database. Turned on again, everything is back; Logbook
  deadlines that passed in between are caught up on the next run.
- A module that needs it is off too (the morning brief without connected
  accounts). The brief without the Logbook leaves out new decisions.

Every change is in the audit log. New modules that come with an update
start on.
