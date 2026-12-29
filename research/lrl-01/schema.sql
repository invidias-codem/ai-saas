-- LRL-01 isolated qualification candidate. NOT a deployable Supabase migration.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'lrl_01_test' THEN
    RAISE EXCEPTION 'LRL-01: disposable lrl_01_test database required';
  END IF;
END
$guard$;
CREATE ROLE lrl_01_owner NOLOGIN NOINHERIT NOCREATEROLE NOCREATEDB NOSUPERUSER NOBYPASSRLS;
CREATE ROLE lrl_01_scout NOLOGIN NOINHERIT NOCREATEROLE NOCREATEDB NOSUPERUSER NOBYPASSRLS;
CREATE ROLE lrl_01_engineer NOLOGIN NOINHERIT NOCREATEROLE NOCREATEDB NOSUPERUSER NOBYPASSRLS;
CREATE ROLE lrl_01_reviewer NOLOGIN NOINHERIT NOCREATEROLE NOCREATEDB NOSUPERUSER NOBYPASSRLS;
CREATE SCHEMA lrl_01 AUTHORIZATION lrl_01_owner;
SET LOCAL ROLE lrl_01_owner;
REVOKE ALL ON SCHEMA lrl_01 FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA lrl_01 REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE TABLE lrl_01.findings (
  id uuid PRIMARY KEY,
  state text NOT NULL CHECK (state IN ('proposed','queued','running','reported','reviewed')),
  revision integer NOT NULL CHECK (revision >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX findings_state_updated ON lrl_01.findings (state, updated_at DESC, id);

CREATE TABLE lrl_01.events (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  finding_id uuid NOT NULL REFERENCES lrl_01.findings(id),
  revision integer NOT NULL CHECK (revision >= 1),
  actor name NOT NULL CHECK (actor IN ('lrl_01_scout','lrl_01_engineer','lrl_01_reviewer')),
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('submit','queue','claim','report','review')),
  state text NOT NULL CHECK (state IN ('proposed','queued','running','reported','reviewed')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 16384),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (finding_id, revision),
  UNIQUE (actor, request_id)
);
CREATE INDEX events_time_sequence ON lrl_01.events (occurred_at, sequence);
ALTER TABLE lrl_01.findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE lrl_01.findings FORCE ROW LEVEL SECURITY;
ALTER TABLE lrl_01.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE lrl_01.events FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_findings ON lrl_01.findings TO lrl_01_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_events ON lrl_01.events TO lrl_01_owner USING (true) WITH CHECK (true);

-- A dedicated backend connection has a unique session_user. Never accept an
-- actor label from JSON, current_user inside definer code, or a shared login.
CREATE FUNCTION lrl_01.require_actor() RETURNS name
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF session_user NOT IN ('lrl_01_scout','lrl_01_engineer','lrl_01_reviewer') THEN
    RAISE EXCEPTION 'ledger identity denied' USING ERRCODE = '42501';
  END IF;
  RETURN session_user;
END
$$;

CREATE FUNCTION lrl_01.require_text(p jsonb, k text, max_len integer) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
BEGIN
  IF jsonb_typeof(p->k) IS DISTINCT FROM 'string'
     OR length(btrim(p->>k)) NOT BETWEEN 1 AND max_len THEN
    RAISE EXCEPTION 'invalid field: %', k USING ERRCODE = '22023';
  END IF;
END
$$;

CREATE FUNCTION lrl_01.append_event(
  p_finding uuid, p_request uuid, p_expected integer, p_kind text, p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  who name := lrl_01.require_actor();
  previous lrl_01.events%ROWTYPE;
  current_finding lrl_01.findings%ROWTYPE;
  inserted lrl_01.events%ROWTYPE;
  required_fields text[];
  field text;
  prior_state text;
  next_state text;
  permitted name;
BEGIN
  IF p_finding IS NULL OR p_request IS NULL OR p_expected IS NULL OR p_expected < 0
     OR p_expected >= 2147483647 OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR octet_length(p_payload::text) > 16384 THEN
    RAISE EXCEPTION 'invalid command' USING ERRCODE = '22023';
  END IF;

  CASE p_kind
    WHEN 'submit' THEN
      permitted := 'lrl_01_scout'; prior_state := NULL; next_state := 'proposed';
      required_fields := ARRAY['title','source_uri','source_revision','hypothesis','initiative','limitations'];
    WHEN 'queue' THEN
      permitted := 'lrl_01_reviewer'; prior_state := 'proposed'; next_state := 'queued';
      required_fields := ARRAY['assignment','acceptance_criteria','review_basis'];
    WHEN 'claim' THEN
      permitted := 'lrl_01_engineer'; prior_state := 'queued'; next_state := 'running';
      required_fields := ARRAY['run_ref'];
    WHEN 'report' THEN
      permitted := 'lrl_01_engineer'; prior_state := 'running'; next_state := 'reported';
      required_fields := ARRAY['outcome','baseline','result','artifact_ref','limitations'];
    WHEN 'review' THEN
      permitted := 'lrl_01_reviewer'; prior_state := 'reported'; next_state := 'reviewed';
      required_fields := ARRAY['decision','review_basis','evidence_ref'];
    ELSE RAISE EXCEPTION 'unsupported event' USING ERRCODE = '22023';
  END CASE;
  IF who <> permitted THEN
    RAISE EXCEPTION 'ledger transition denied' USING ERRCODE = '42501';
  END IF;
  IF NOT (p_payload ?& required_fields) OR p_payload - required_fields <> '{}'::jsonb THEN
    RAISE EXCEPTION 'unexpected or missing fields' USING ERRCODE = '22023';
  END IF;
  FOREACH field IN ARRAY required_fields LOOP
    PERFORM lrl_01.require_text(p_payload, field, 4000);
  END LOOP;
  IF p_kind = 'submit' AND
     ((p_payload->>'source_uri') !~ '^https://[^[:space:]]+$'
       OR length(p_payload->>'source_uri') > 1032
       OR length(p_payload->>'source_revision') > 256) THEN
    RAISE EXCEPTION 'source must have HTTPS reference and bounded revision' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'report' AND p_payload->>'outcome' NOT IN ('supported','rejected','inconclusive','blocked') THEN
    RAISE EXCEPTION 'invalid outcome' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'review' AND p_payload->>'decision' NOT IN ('accepted','rejected','needs_revision') THEN
    RAISE EXCEPTION 'invalid review decision' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries for a single actor/request, then serialize finding state.
  -- Call one command per READ COMMITTED transaction. A hash collision merely
  -- serializes distinct commands; the exact unique key decides identity.
  PERFORM pg_advisory_xact_lock(hashtextextended(who::text || ':' || p_request::text, 0));
  SELECT * INTO previous FROM lrl_01.events
    WHERE actor = who AND request_id = p_request;
  IF FOUND THEN
    IF previous.finding_id <> p_finding OR previous.kind <> p_kind
       OR previous.revision <> p_expected + 1 OR previous.payload <> p_payload THEN
      RAISE EXCEPTION 'idempotency key conflict' USING ERRCODE = '23505';
    END IF;
    RETURN to_jsonb(previous);
  END IF;

  IF p_kind = 'submit' THEN
    IF p_expected <> 0 THEN
      RAISE EXCEPTION 'new finding requires revision zero' USING ERRCODE = '40001';
    END IF;
    INSERT INTO lrl_01.findings(id,state,revision) VALUES (p_finding,next_state,1);
  ELSE
    SELECT * INTO current_finding FROM lrl_01.findings WHERE id = p_finding FOR UPDATE;
    IF NOT FOUND OR current_finding.state <> prior_state OR current_finding.revision <> p_expected THEN
      RAISE EXCEPTION 'finding missing or stale revision' USING ERRCODE = '40001';
    END IF;
    UPDATE lrl_01.findings SET state = next_state, revision = p_expected+1, updated_at = clock_timestamp()
      WHERE id = p_finding;
  END IF;
  INSERT INTO lrl_01.events(finding_id,revision,actor,request_id,kind,state,payload)
    VALUES(p_finding,p_expected+1,who,p_request,p_kind,next_state,p_payload) RETURNING * INTO inserted;
  RETURN to_jsonb(inserted);
END
$$;

CREATE FUNCTION lrl_01.inbox(p_state text, p_limit integer) RETURNS SETOF lrl_01.findings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM lrl_01.require_actor();
  IF p_state IS NULL OR p_state NOT IN ('proposed','queued','running','reported','reviewed')
      OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid inbox request' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT * FROM lrl_01.findings WHERE state = p_state ORDER BY updated_at DESC,id LIMIT p_limit;
END
$$;

CREATE FUNCTION lrl_01.history(p_finding uuid) RETURNS SETOF lrl_01.events
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM lrl_01.require_actor();
  IF p_finding IS NULL THEN RAISE EXCEPTION 'missing finding' USING ERRCODE = '22023'; END IF;
  RETURN QUERY SELECT * FROM lrl_01.events WHERE finding_id = p_finding ORDER BY revision;
END
$$;

-- Daily report paging only; not a durable changefeed/checkpoint. Export using a
-- consistent read snapshot, then repeat overlapping windows to catch late commits.
CREATE FUNCTION lrl_01.daily_events(p_start timestamptz, p_end timestamptz, p_after bigint, p_limit integer)
RETURNS SETOF lrl_01.events LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM lrl_01.require_actor();
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_end <= p_start OR p_end - p_start > interval '2 days'
     OR p_after IS NULL OR p_after < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid report window' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT * FROM lrl_01.events WHERE occurred_at >= p_start AND occurred_at < p_end
    AND sequence > p_after ORDER BY sequence LIMIT p_limit;
END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA lrl_01 FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA lrl_01 FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA lrl_01 FROM PUBLIC;
GRANT USAGE ON SCHEMA lrl_01 TO lrl_01_scout,lrl_01_engineer,lrl_01_reviewer;
GRANT EXECUTE ON FUNCTION lrl_01.append_event(uuid,uuid,integer,text,jsonb),
  lrl_01.inbox(text,integer), lrl_01.history(uuid), lrl_01.daily_events(timestamptz,timestamptz,bigint,integer)
  TO lrl_01_scout,lrl_01_engineer,lrl_01_reviewer;
RESET ROLE;
COMMIT;
