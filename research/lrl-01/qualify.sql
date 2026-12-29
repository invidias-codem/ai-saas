\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'lrl_01_test' THEN RAISE EXCEPTION 'isolation guard'; END IF;
  IF EXISTS (
    SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='lrl_01' AND c.relname IN ('findings','events')
      AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
  ) THEN RAISE EXCEPTION 'RLS disabled'; END IF;
  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='lrl_01' AND c.relname IN ('findings','events')) <> 2 THEN RAISE EXCEPTION 'missing tables'; END IF;
  IF has_schema_privilege('anon','lrl_01','USAGE') OR has_schema_privilege('authenticated','lrl_01','USAGE')
     OR has_schema_privilege('service_role','lrl_01','USAGE') THEN RAISE EXCEPTION 'unexpected API schema access'; END IF;
  IF has_function_privilege('anon','lrl_01.append_event(uuid,uuid,integer,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'public execution'; END IF;
  IF has_table_privilege('lrl_01_scout','lrl_01.events','INSERT')
     OR has_table_privilege('lrl_01_engineer','lrl_01.events','UPDATE')
     OR has_table_privilege('lrl_01_reviewer','lrl_01.events','DELETE') THEN RAISE EXCEPTION 'direct event writes'; END IF;
END $$;
SET SESSION AUTHORIZATION lrl_01_scout;
DO $$
DECLARE
  id constant uuid := '10000000-0000-0000-0000-000000000001';
  cmd constant uuid := '20000000-0000-0000-0000-000000000001';
  payload constant jsonb := '{"title":"Synthetic context research","source_uri":"https://example.invalid/paper","source_revision":"v1","hypothesis":"Synthetic hypothesis","initiative":"LOCPC-02","limitations":"Fixture only"}';
  first_result jsonb;
  retry_result jsonb;
BEGIN
  first_result := lrl_01.append_event(id,cmd,0,'submit',payload);
  retry_result := lrl_01.append_event(id,cmd,0,'submit',payload);
  IF first_result IS DISTINCT FROM retry_result OR first_result->>'state' <> 'proposed' THEN RAISE EXCEPTION 'retry mismatch'; END IF;
  BEGIN
    PERFORM lrl_01.append_event(id,cmd,0,'submit',payload || '{"title":"changed"}');
    RAISE EXCEPTION 'different payload accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000002',1,'queue',
      '{"assignment":"test","acceptance_criteria":"test","review_basis":"test"}');
    RAISE EXCEPTION 'scout queued own proposal';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000099',0,'submit',payload || '{"raw_post":"bad"}');
    RAISE EXCEPTION 'unknown field accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    DELETE FROM lrl_01.events;
    RAISE EXCEPTION 'direct deletion allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM lrl_01.history(id)) <> 1 THEN RAISE EXCEPTION 'duplicate event'; END IF;
END $$;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION lrl_01_reviewer;
SELECT lrl_01.append_event('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002',1,'queue',
  '{"assignment":"Synthetic benchmark","acceptance_criteria":"Compare baseline","review_basis":"Independent fixture review"}')->>'state' AS queued;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION lrl_01_engineer;
DO $$
DECLARE id constant uuid := '10000000-0000-0000-0000-000000000001';
BEGIN
  IF (SELECT count(*) FROM lrl_01.inbox('queued',100)) <> 1 THEN RAISE EXCEPTION 'missing inbox'; END IF;
  PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000003',2,'claim','{"run_ref":"synthetic-run"}');
  BEGIN
    PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000099',2,'claim','{"run_ref":"second-run"}');
    RAISE EXCEPTION 'stale claim accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000004',3,'report',
    '{"outcome":"rejected","baseline":"control","result":"No improvement","artifact_ref":"fixture:sha256","limitations":"Synthetic only"}');
  BEGIN
    PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000005',4,'review',
      '{"decision":"accepted","review_basis":"self-review","evidence_ref":"fixture"}');
    RAISE EXCEPTION 'self-review accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION lrl_01_reviewer;
SELECT lrl_01.append_event('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000005',4,'review',
  '{"decision":"accepted","review_basis":"Negative result independently checked","evidence_ref":"synthetic evidence"}')->>'state' AS reviewed;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION lrl_01_scout;
DO $$
DECLARE id constant uuid := '10000000-0000-0000-0000-000000000001';
BEGIN
  IF (SELECT count(*) FROM lrl_01.history(id)) <> 5 THEN RAISE EXCEPTION 'history incomplete'; END IF;
  IF (SELECT payload->>'outcome' FROM lrl_01.history(id) WHERE kind='report') <> 'rejected' THEN RAISE EXCEPTION 'negative evidence lost'; END IF;
  IF (SELECT count(*) FROM lrl_01.daily_events(now()-interval '1 hour', now()+interval '1 hour',0,100)) <> 5 THEN RAISE EXCEPTION 'report incomplete'; END IF;
  IF (SELECT count(*) FROM lrl_01.inbox('reviewed',100)) <> 1 THEN RAISE EXCEPTION 'feedback missing'; END IF;
  BEGIN
    PERFORM lrl_01.append_event(id,'20000000-0000-0000-0000-000000000006',5,'publish','{}');
    RAISE EXCEPTION 'publication allowed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION anon;
DO $$
BEGIN
  BEGIN
    PERFORM lrl_01.inbox('reviewed',10);
    RAISE EXCEPTION 'anon read allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
ROLLBACK;
DO $$
BEGIN
  IF EXISTS (SELECT FROM lrl_01.events) OR EXISTS (SELECT FROM lrl_01.findings) THEN RAISE EXCEPTION 'fixture cleanup failed'; END IF;
END $$;
\echo 'LRL-01 PostgreSQL qualification PASS (synthetic identities only)'
