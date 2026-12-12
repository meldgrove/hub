-- Operator-only, local output. Use one verified Hub user ID per run (docs/retired-work.md).
\set ON_ERROR_STOP on
SELECT to_regclass('hub_retired_work.records') IS NOT NULL AS have_records \gset
\if :have_records
  -- Keep hidden comments in the protected backup only, never in the person's output.
  SELECT row_to_json(visible) FROM (
    SELECT r.kind, r.id, r.visibility, r.owner_id, r.creator_id,
      CASE WHEN r.kind = 'task' THEN jsonb_set(r.payload, '{comments}',
        jsonb_path_query_array(r.payload, '$.comments[*] ? (@.hidden_at == null)'))
      ELSE r.payload END AS payload
    FROM hub_retired_work.records r
    JOIN public.users person ON person.id = :'person_id'::uuid
    WHERE person.role IN ('member','admin')
      AND (r.visibility = 'members' OR person.id IN (r.creator_id,r.owner_id))
  ) visible ORDER BY visible.kind, visible.id;
\endif
