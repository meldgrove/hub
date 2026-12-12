# Upgrading from Projects

**The upgrade permanently deletes meeting actions and the tasks they created.**
This includes completed, edited, archived and reassigned copies, even after
a move to a project. No action export is made and nothing is added to the
notes. Meeting notes, transcripts, decisions and the previous log in a
recurring series stay in place.

Hub keeps independent work in a protected local archive. It sends nothing
to another service. Old Projects links open **My tasks**, which still
shows Logbook requests, Handbook reviews and optional Notion tasks.
Old API calls to Projects and meeting actions return 404. Reload any open
tabs and refresh the tool list in AI apps.

## Upgrade and verify

1. Schedule downtime. Stop every old web and worker process before applying
   migrations. Check that the normal [backup](deployment.md#backups) can
   be restored in isolation. Keep backups private under the normal
   retention policy. Earlier snapshots still contain deleted records.
2. Rehearse the upgrade on an isolated restore first. Before the migration,
   check the inventory below as the database operator. It counts links
   without printing task text. The migration itself locks the source
   tables and checks every link before removing anything.
3. Run the new image's `migrate` command. On an error, keep traffic off
   and resolve the reported record as described below. An error rolls back
   the migration. On success, compare the retained work with its previous
   owners and access, and check a sample of meeting notes and decisions.
4. [Review staff identities](identity-and-access.md#review-staff-identities)
   and [grant the backup login access to the archive](deployment.md#meldgrove-backups)
   before starting the upgraded web and worker processes. The worker rebuilds
   meeting search documents and embeddings. Project entries and cached
   briefs that could contain a due task are removed. Check search, a
   recurring meeting and **My tasks** as a member.

```sql
SELECT (SELECT count(*) FROM projects) AS projects,
       (SELECT count(*) FROM project_tasks WHERE project_id IS NOT NULL) AS in_projects,
       (SELECT count(*) FROM project_tasks WHERE project_id IS NULL) AS private_tasks,
       count(*) AS meeting_actions,
       count(project_task_id) AS links,
       count(DISTINCT project_task_id) AS linked_tasks
FROM meeting_tasks;
```

The number of links may be smaller than the number of copies removed.
Older versions kept a task when someone removed its action or deleted its
meeting. Hub checks the original description and title in task history,
the creator, creation time, original inbox and meeting history. Changes
to the current assignee alone do not make a task independent.

## If the upgrade stops

- **Ambiguous meeting action** or **inconsistent history**. Check the
  reported ID against the original records and a consistent backup.
  Correct only a verified bad association, such as a duplicated link.
  Never infer ownership from a name, title or current assignee.
- **Unverified orphan task**. A task has the original meeting description
  but too little history to decide if it is a generated copy. Verify the
  task ID, original creator and origin with the owner. Stop if uncertain.
  For confirmed cases only, use the following SQL in the old database.
  Supply `psql` variables `task_id` and `creator_id` with the verified UUIDs,
  and `generated` with `true` for a copy to delete or `false` for independent
  work to keep. Enter one row per verified task.

```sql
CREATE TABLE IF NOT EXISTS public.hub_orphan_review (
  task_id uuid PRIMARY KEY,
  creator_id uuid NOT NULL,
  generated boolean NOT NULL
);
INSERT INTO public.hub_orphan_review VALUES
  (:'task_id'::uuid, :'creator_id'::uuid, :'generated'::boolean);
```

Retry the migration. It checks the creator and rejects overrides of
linked tasks or verified copies. It removes the review table on success.

## Move independent work

The migration creates `hub_retired_work.records` only when there is
independent work. Include this schema in [database backups](deployment.md#meldgrove-backups). It holds
projects and tasks with original IDs, membership, owners, creators,
comments and change history. Hub has no page, search source or AI tool
for these records. Keep database access restricted to operators.

To prepare a local copy for one person, verify their current access with a
fresh Hub sign-in and confirm the Hub user UUID. Run the following from the source checkout with `psql`
connected to Hub. Protect the output as personal data.

```sh
psql -XAt -v person_id="$HUB_USER_ID" -f scripts/read-retired-work.sql
```

Each JSON line is a record. The script omits hidden comments. Current
members and admins can read projects and their tasks. A private inbox
task is visible only to its creator and current assignee, including when
the requester is an admin. Accounts without a role receive nothing.

Before importing anywhere, map IDs to verified accounts and check the
destination's permissions. Keep each private task and its history limited
to the same readers. Preserve project membership and edit rights. Leave
work in the archive if those permissions cannot be reproduced.

## Recovery

Restore the whole database, including the matching migration history,
in isolation. Apply all migrations with the current release before
reopening access. Repeat any orphan review required by an older snapshot.
A second run on an upgraded database leaves the archive unchanged.
Startup refuses old tables, action history and stale search documents.
Never overlay old records onto an upgraded database or start an old image
against it.
