-- D21. Metadata only on an authorized database. No application rows, role
-- changes, function invocations, object definitions or credential values.
-- A present object is not proof of access policy correctness or data quality.
WITH expected(name, required) AS (
  VALUES
    ('ucol_workflows', ARRAY[]::text[]),
    ('memory_events', ARRAY['id','user_id','workspace_id','source','latencyMs','tokensIn','tokensOut','created_at']),
    ('slack_integrations', ARRAY[]::text[]),
    ('kv_store', ARRAY[]::text[]),
    ('agent_task_stream_events', ARRAY[]::text[]),
    ('agents', ARRAY[]::text[]),
    ('wm_knowledge_nodes', ARRAY[]::text[]),
    ('relay_devices', ARRAY['user_id','device_id']),
    ('agent_approvals', ARRAY[]::text[]),
    ('jepa_execution_traces', ARRAY[]::text[]),
    ('wm_nodes_view', ARRAY[]::text[]),
    ('wm_edges_view', ARRAY[]::text[]),
    ('agent_tasks', ARRAY['id','user_id','workspace_id','status']),
    ('conversation_runs', ARRAY['id','conversation_id','workspace_id','user_id','status','request_key','last_event_sequence']),
    ('conversation_run_events', ARRAY['run_id','event_sequence','event_kind']),
    ('video_generation_jobs', ARRAY['id','user_id','operation_key','status','object_path']),
    ('creator_applications', ARRAY['id','user_id','application','status','created_at','reviewed_at','reviewed_by'])
), objects AS (
  SELECT e.*, c.oid, c.relkind, c.relrowsecurity
  FROM expected e LEFT JOIN pg_catalog.pg_class c
    ON c.relnamespace = 'public'::regnamespace AND c.relname = e.name AND c.relkind IN ('r','p','v','m')
), inventory AS (
  SELECT name, coalesce(relkind::text,'missing') AS kind,
    ARRAY(SELECT field FROM unnest(required) AS t(field)
          WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid=o.oid
                 AND a.attname=field AND a.attnum>0 AND NOT a.attisdropped)) AS missing_columns,
    CASE WHEN relkind IN ('r','p') THEN relrowsecurity END AS rls,
    (SELECT jsonb_object_agg(r.rolname,jsonb_build_object(
        'select',has_table_privilege(r.oid,o.oid,'SELECT'),
        'insert',has_any_column_privilege(r.oid,o.oid,'INSERT'),
        'update',has_any_column_privilege(r.oid,o.oid,'UPDATE'),
        'delete',has_table_privilege(r.oid,o.oid,'DELETE')))
     FROM pg_catalog.pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
       AND o.oid IS NOT NULL) AS grants
  FROM objects o
  UNION ALL
  SELECT f.name, CASE WHEN p.oid IS NULL THEN 'missing' ELSE 'rpc(' || oidvectortypes(p.proargtypes) || ')' END,
    ARRAY[]::text[], NULL::boolean,
    (SELECT jsonb_object_agg(r.rolname,jsonb_build_object('execute',has_function_privilege(r.oid,p.oid,'EXECUTE')))
     FROM pg_catalog.pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
       AND p.oid IS NOT NULL)
  FROM (VALUES ('increment_count'),('commit_document_archival'),('reserve_credits'),
               ('admit_execution'),('acknowledge_dispatch'),('release_admission')) AS f(name)
  LEFT JOIN pg_catalog.pg_proc p ON p.pronamespace='public'::regnamespace AND p.proname=f.name AND p.prokind='f'
)
SELECT * FROM inventory ORDER BY name, kind;
