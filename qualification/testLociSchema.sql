-- From repository root, pipe the fixture with the query inlined into psql.
-- awk '/^-- INVENTORY$/{system("cat qualification/lociSchema.sql"); next} 1' qualification/testLociSchema.sql | psql -X -v ON_ERROR_STOP=1 -d loci_schema_fixture
-- Only on a blank, isolated database. The test deliberately requires a
-- fresh namespace and rolls back all fixture objects.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'loci_schema_fixture' OR EXISTS
    (SELECT 1 FROM pg_tables WHERE schemaname='public') THEN
    RAISE EXCEPTION 'Requires a new disposable loci_schema_fixture database';
  END IF;
END $$;
CREATE TABLE public.memory_events (id uuid, user_id text, created_at timestamptz);
REVOKE ALL ON public.memory_events FROM PUBLIC;
ALTER TABLE public.memory_events ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.increment_count(integer) RETURNS integer LANGUAGE sql AS 'SELECT $1+1';
CREATE TEMP TABLE observed AS
-- INVENTORY
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM observed WHERE name='memory_events' AND rls
    AND 'workspace_id'=ANY(missing_columns) AND NOT 'user_id'=ANY(missing_columns))
    THEN RAISE EXCEPTION 'Column drift undetected'; END IF;
  IF NOT EXISTS(SELECT 1 FROM observed WHERE name='conversation_runs' AND kind='missing')
    THEN RAISE EXCEPTION 'Missing object undetected'; END IF;
  IF NOT EXISTS(SELECT 1 FROM observed WHERE name='increment_count' AND kind='rpc(integer)')
    THEN RAISE EXCEPTION 'Signature missing'; END IF;
END $$;
ROLLBACK;
