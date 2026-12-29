#!/usr/bin/env bash
set -euo pipefail
[[ "${PGDATABASE:-}" == lrl_01_test && "${PGHOST:-}" == localhost ]] || { echo "Disposable local qualification DB required" >&2; exit 1; }
id='10000000-0000-0000-0000-000000000002'
psql -X -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
SET SESSION AUTHORIZATION lrl_01_scout;
SELECT lrl_01.append_event('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000011',0,'submit',
 '{"title":"race fixture","source_uri":"https://example.invalid/race","source_revision":"v1","hypothesis":"race","initiative":"LRL-01","limitations":"fixture only"}');
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION lrl_01_reviewer;
SELECT lrl_01.append_event('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000012',1,'queue','{"assignment":"race","acceptance_criteria":"one claim","review_basis":"synthetic"}');
SQL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# First process locks the row and deliberately holds the transaction open.
psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose >"$tmp/first" 2>&1 <<'SQL' &
SET SESSION AUTHORIZATION lrl_01_engineer;
BEGIN;
SELECT lrl_01.append_event('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000013',2,'claim','{"run_ref":"first"}');
SELECT pg_sleep(2);
COMMIT;
SQL
first=$!
# Wait for the first process's row lock; verify the worker holds a live transaction.
ready=false
for _ in {1..50}; do
  if psql -X -At -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename='lrl_01_engineer' AND query LIKE 'SELECT pg_sleep(2)%')" | grep -qx t; then ready=true; break; fi
  # SET SESSION AUTHORIZATION can leave pg_stat_activity.usename as original login;
  # detect the exact synthetic sleep in this isolated DB, excluding ourselves.
  if psql -X -At -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND query='SELECT pg_sleep(2);')" | grep -qx t; then ready=true; break; fi
  sleep 0.05
done
if ! "$ready"; then wait "$first" || true; cat "$tmp/first"; echo "First claimant did not reach lock barrier"; exit 1; fi
set +e
psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose >"$tmp/second" 2>&1 <<'SQL'
SET SESSION AUTHORIZATION lrl_01_engineer;
SELECT lrl_01.append_event('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000014',2,'claim','{"run_ref":"second"}');
SQL
second_status=$?
set -e
wait "$first"
[[ "$second_status" -ne 0 ]] && grep -q '40001: finding missing or stale revision' "$tmp/second" || { cat "$tmp/second"; echo "Unexpected race result"; exit 1; }
[[ $(psql -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM lrl_01.events WHERE finding_id='$id' AND kind='claim'") == 1 ]]
# Fixture-only cleanup; connection target remains the disposable runner.
psql -X -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
BEGIN;
DO $$BEGIN IF current_database() <> 'lrl_01_test' THEN RAISE EXCEPTION 'isolation guard'; END IF; END$$;
DELETE FROM lrl_01.events WHERE finding_id='10000000-0000-0000-0000-000000000002';
DELETE FROM lrl_01.findings WHERE id='10000000-0000-0000-0000-000000000002';
DO $$BEGIN IF EXISTS(SELECT FROM lrl_01.events) OR EXISTS(SELECT FROM lrl_01.findings) THEN RAISE EXCEPTION 'cleanup failed'; END IF; END$$;
COMMIT;
SQL
echo "LRL-01 concurrent claimant qualification PASS"
