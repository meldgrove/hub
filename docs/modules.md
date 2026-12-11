# Modules

The Hub is built from modules. Admins turn off the ones their organisation
does not use under **Administration → Modules**; everyone else simply no
longer sees them.

| Module             | What it adds                                                                                                                                                                        | Needs              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Connected accounts | Each person connects their own Google and Notion accounts: today's meetings, important emails and open tasks on the overview ([Connected accounts](connected-accounts.md)).         |                    |
| Morning brief      | A short summary of each person's day at the top of the overview, written by the AI model ([Morning brief](morning-brief.md)).                                                       | Connected accounts |
| Logbook            | Updates, decisions and learnings, and proposals decided by consent; important decisions on the overview ([Logbook](logbook.md)).                                                    |                    |
| IT knowledge base  | The pages its site sends, in search and for AI apps and bots ([IT knowledge base](it-knowledge-base.md)).                                                                           |                    |
| Projects           | Projects with tasks, comments and the history of every change; AI apps change tasks for their person, and people undo it ([Projects](projects.md)).                                 |                    |
| Handbook           | Spaces of pages for everyone or for teams; editors change them, others and AI apps suggest changes for review; read-only spaces from GitHub repositories ([Handbook](handbook.md)). |                    |

The overview, My tasks, people and teams, search, AI apps
([AI apps](agents.md)), My settings and the administration are always on.

## Turning a module off

- It disappears for everyone: its pages answer "not found", its sidebar
  entries, overview cards and settings go, and its API answers 404.
- Its scheduled work stops (the briefs, the Logbook's deadlines, the syncs
  of spaces from GitHub).
- Search leaves out its documents (Logbook entries, IT knowledge base
  pages, projects and tasks, Handbook pages), also for AI apps and bots,
  and AI apps no longer get its tools (Projects, Handbook). Other apps' deliveries to it (the IT
  knowledge base's and GitHub's webhooks) answer 404.
- Its data stays: entries, projects, pages and uploads, briefs, connected
  accounts and their access stay in the database. Turned on again, everything is back; Logbook
  deadlines that passed in between are caught up on the next run.
- A module that needs it is off too (the morning brief without connected
  accounts). The brief without the Logbook leaves out new decisions.

Every change is in the audit log. New modules that come with an update
start on.
