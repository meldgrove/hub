-- This migration runs with the other migrations in one transaction. Nothing is sent off the server.
-- Refuse a partial restore. A repeat on an already upgraded database changes nothing.
DO $retire$
DECLARE
  invalid_id uuid;
  remaining bigint;
BEGIN
  IF to_regclass('public.meeting_tasks') IS NULL THEN
    IF to_regclass('public.project_tasks') IS NOT NULL OR to_regclass('public.projects') IS NOT NULL
       OR to_regclass('public.project_events') IS NOT NULL OR to_regclass('public.project_members') IS NOT NULL
       OR to_regclass('public.project_comments') IS NOT NULL THEN
      RAISE EXCEPTION 'Incomplete project schema. Restore a consistent database before upgrading.';
    END IF;
    RETURN;
  END IF;

  LOCK TABLE meetings, meeting_tasks, meeting_events, projects, project_tasks, project_events,
    project_comments, project_members, knowledge_queue, knowledge_documents, briefs IN ACCESS EXCLUSIVE MODE;

  -- Old versions did not enforce the link with a foreign key. Never delete an independent
  -- inbox task on the strength of the link, the current assignee or a matching title alone.
  -- Both records were inserted in the same transaction (created_at defaults to now()).
  -- A generated task can subsequently be edited, reassigned, archived or moved into a project.
  CREATE TEMP TABLE retirement_inventory ON COMMIT DROP AS
    SELECT t.id, t.created_by, t.created_at,
      coalesce((SELECT e.changes #>> '{title,from}' FROM project_events e
        WHERE e.task_id = t.id AND e.changes ? 'title' ORDER BY e.created_at, e.id LIMIT 1),
        t.title) AS initial_title,
      substring(coalesce(
        (SELECT e.changes #>> '{description,from}' FROM project_events e
          WHERE e.task_id = t.id AND e.changes ? 'description' ORDER BY e.created_at, e.id LIMIT 1),
        t.description
      ) FROM '^From the meeting log ".*": https?://.+/meetings/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$') AS initial_log,
      (SELECT count(*) = 1 AND bool_and(e.actor_id = t.created_by AND e.project_id IS NULL)
        FROM project_events e WHERE e.task_id = t.id AND e.action = 'task.created') AS created_in_inbox,
      false AS generated
    FROM project_tasks t;
  ALTER TABLE retirement_inventory ADD PRIMARY KEY (id);

  CREATE INDEX ON retirement_inventory (created_at,created_by) WHERE initial_log IS NOT NULL;
  -- The old link has neither an index nor a uniqueness constraint.
  CREATE INDEX ON meeting_tasks (project_task_id) WHERE project_task_id IS NOT NULL;
  SELECT m.id INTO invalid_id FROM meeting_tasks m
    LEFT JOIN retirement_inventory i ON i.id = m.project_task_id
    WHERE m.project_task_id IS NOT NULL AND (
      i.id IS NULL OR i.created_by <> m.created_by OR i.created_at <> m.created_at
      OR i.initial_log IS DISTINCT FROM m.meeting_id::text OR NOT i.created_in_inbox
      OR i.initial_title IS DISTINCT FROM m.title
      OR EXISTS (SELECT FROM meeting_tasks other WHERE other.project_task_id = i.id AND other.id <> m.id)
    ) LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Ambiguous meeting action %. Verify its original creator and task link before upgrading.', invalid_id;
  END IF;

  UPDATE retirement_inventory i SET generated = true
    FROM meeting_tasks m WHERE m.project_task_id = i.id;

  -- Removing an action in the old UI left its inbox copy. Match the original creation event,
  -- including the transaction timestamp. Never infer ownership from a name or email.
  UPDATE retirement_inventory i SET generated = true
    WHERE NOT i.generated AND i.created_in_inbox AND i.initial_log IS NOT NULL
    AND (SELECT count(*) FROM meeting_events e WHERE e.meeting_id = i.initial_log::uuid
      AND e.action = 'task.added' AND e.at = i.created_at AND e.actor_id = i.created_by
      AND e."after" = i.initial_title) = 1
    AND NOT EXISTS (SELECT FROM retirement_inventory other WHERE other.id <> i.id
      AND other.created_by = i.created_by AND other.created_at = i.created_at
      AND other.initial_log = i.initial_log AND other.initial_title = i.initial_title);

  -- Deleting a whole log also deleted its history. An operator must resolve such an orphan
  -- against the original owner. Only explicit, unlinked candidates can be classified this way.
  IF to_regclass('public.hub_orphan_review') IS NOT NULL THEN
    SELECT r.task_id INTO invalid_id FROM public.hub_orphan_review r
      LEFT JOIN retirement_inventory i ON i.id = r.task_id
      WHERE i.id IS NULL OR i.generated OR i.initial_log IS NULL
        OR i.created_by IS DISTINCT FROM r.creator_id OR r.generated IS NULL
        OR (r.generated AND NOT i.created_in_inbox)
        OR (SELECT count(*) FROM public.hub_orphan_review o WHERE o.task_id = r.task_id) <> 1
      LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'Invalid orphan classification for task %', invalid_id; END IF;
    UPDATE retirement_inventory i SET generated = r.generated, initial_log = NULL
      FROM public.hub_orphan_review r WHERE r.task_id = i.id;
    DROP TABLE public.hub_orphan_review;
  END IF;
  SELECT id INTO invalid_id FROM retirement_inventory WHERE initial_log IS NOT NULL AND NOT generated LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Unverified orphan task %. Check its creator and follow the upgrade instructions.', invalid_id;
  END IF;

  -- Every comment/event must follow its own task, including undo history. Refuse an
  -- inconsistent association before grouping content into per-record migration bundles.
  SELECT e.id INTO invalid_id FROM project_events e
    LEFT JOIN project_comments c ON c.id = e.comment_id
    LEFT JOIN project_events undone ON undone.id = e.undoes
    WHERE (e.comment_id IS NOT NULL AND e.task_id IS DISTINCT FROM c.task_id)
       OR (e.undoes IS NOT NULL AND e.task_id IS DISTINCT FROM undone.task_id)
       OR (e.project_id IS NULL AND e.task_id IS NULL)
    LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'Inconsistent project history at event %', invalid_id; END IF;

  -- A local, operator-only archive of independent work. It has no application API or search
  -- source. Store each private task together with its own comments and history, never with
  -- the project or the people who used to have access to it.
  SELECT count(*) INTO remaining FROM retirement_inventory WHERE NOT generated;
  IF remaining > 0 OR EXISTS (SELECT FROM projects) THEN
    CREATE SCHEMA hub_retired_work;
    REVOKE ALL ON SCHEMA hub_retired_work FROM PUBLIC;
    CREATE TABLE hub_retired_work.records (
      kind text NOT NULL, id uuid NOT NULL, visibility text NOT NULL,
      owner_id uuid, creator_id uuid NOT NULL, payload jsonb NOT NULL,
      PRIMARY KEY (kind,id), CHECK (visibility IN ('members','private'))
    );
    REVOKE ALL ON hub_retired_work.records FROM PUBLIC;
    INSERT INTO hub_retired_work.records
      SELECT 'project', p.id, 'members', p.owner_id, p.created_by, jsonb_build_object(
        'project', to_jsonb(p),
        'members', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.user_id)
          FROM project_members m WHERE m.project_id = p.id), '[]'::jsonb),
        'history', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at,e.id)
          FROM project_events e WHERE e.project_id = p.id AND e.task_id IS NULL), '[]'::jsonb)
      ) FROM projects p;
    INSERT INTO hub_retired_work.records
      SELECT 'task', t.id, CASE WHEN t.project_id IS NULL THEN 'private' ELSE 'members' END,
        t.assignee_id, t.created_by, jsonb_build_object(
          'task', to_jsonb(t),
          'comments', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at,c.id)
            FROM project_comments c WHERE c.task_id = t.id), '[]'::jsonb),
          'history', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at,e.id)
            FROM project_events e WHERE e.task_id = t.id), '[]'::jsonb)
        ) FROM project_tasks t JOIN retirement_inventory i ON i.id = t.id WHERE NOT i.generated;
    IF (SELECT count(*) FROM hub_retired_work.records) <> remaining + (SELECT count(*) FROM projects) THEN
      RAISE EXCEPTION 'Could not preserve all independent work';
    END IF;
  END IF;

  -- Brief summaries can paraphrase a due task without citing it. Invalidate caches
  -- only for possible readers and days, accounting for edits to the assignee or due
  -- date. An undated task could never enter the brief. Always remove direct links.
  WITH readers AS (
    SELECT id, assignee_id::text AS person FROM project_tasks WHERE assignee_id IS NOT NULL
    UNION ALL
    SELECT e.task_id, value.person FROM project_events e
      CROSS JOIN LATERAL (VALUES (e.changes #>> '{assigneeId,from}'), (e.changes #>> '{assigneeId,to}')) value(person)
      WHERE e.changes ? 'assigneeId'
  ), dates AS (
    SELECT id, due_date AS due FROM project_tasks WHERE due_date IS NOT NULL
    UNION ALL
    SELECT e.task_id, value.due::date FROM project_events e
      CROSS JOIN LATERAL (VALUES (e.changes #>> '{dueDate,from}'), (e.changes #>> '{dueDate,to}')) value(due)
      WHERE e.changes ? 'dueDate'
  )
  DELETE FROM briefs b WHERE b.points @? '$[*].url ? (@ starts with "/projects/")'
    OR EXISTS (SELECT FROM readers r JOIN dates d USING (id) JOIN retirement_inventory i USING (id)
      WHERE r.person = b.user_id::text AND d.due <= b.date AND b.updated_at >= i.created_at);

  -- Deleting documents also deletes all their vector passages (ON DELETE CASCADE).
  DELETE FROM knowledge_documents WHERE source IN ('projects','meetings');
  DELETE FROM knowledge_queue WHERE source IN ('projects','meetings');
  INSERT INTO knowledge_queue (source,key) SELECT 'meetings',id::text FROM meetings;
  UPDATE settings SET value = value #- '{versions,projects}' #- '{versions,meetings}' WHERE key = 'knowledge';
  UPDATE settings SET value = jsonb_set(value, '{off}', (value->'off') - 'projects')
    WHERE key = 'modules' AND jsonb_typeof(value->'off') = 'array';
  DELETE FROM settings WHERE key = 'projects';
  UPDATE agent_activity SET query = NULL WHERE action IN ('list_projects','get_project','list_tasks',
    'get_task','create_task','update_task','add_comment') OR (action = 'fetch' AND query LIKE 'projects:%');

  DELETE FROM meeting_events WHERE action IN ('task.added','task.removed');
  ALTER TABLE meeting_events DROP CONSTRAINT meeting_events_action_check;
  ALTER TABLE meeting_events ADD CONSTRAINT meeting_events_action_check CHECK (action IN (
    'log.created','log.changed','transcript.changed','decision.added','decision.removed',
    'draft.added','draft.used','draft.dismissed'));
  -- RESTRICT is deliberate. An unexpected outside dependency must stop the upgrade.
  DROP TABLE meeting_tasks, project_events, project_comments, project_members, project_tasks, projects;
END
$retire$;
