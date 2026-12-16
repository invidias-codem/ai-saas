#!/usr/bin/env bash
set -euo pipefail
image="${1:?candidate image required}"
fixture="$(mktemp -d)"
name="lattice-qa-${GITHUB_RUN_ID:-$$}-${GITHUB_RUN_ATTEMPT:-1}"
compose_name="${name}-compose"
compose() {
  docker compose --project-name "$compose_name" -f "$fixture/docker-compose.yml" -f "$fixture/override.yml" "$@"
}
cleanup() {
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -rf "$fixture"
}
trap cleanup EXIT
# All values below are intentionally synthetic. No production env is loaded.
cat > "$fixture/.env" <<'ENV'
DEPLOYMENT_MODE=A
PREFLIGHT_SECRET=synthetic-container-preflight-fixture
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-anon-fixture
SUPABASE_SECRET_KEY=sb_secret_synthetic_container_fixture
CLERK_SECRET_KEY=sk_test_synthetic_container_fixture
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_Y2xlcmsuZXhhbXBsZS5jb20k
GOOGLE_API_KEY=synthetic-google-fixture
ENV
chmod 600 "$fixture/.env"
cp docker-compose.yml "$fixture/docker-compose.yml"
# Use the exact built image and repository Compose healthcheck; prevent
# external network access and publication of the appliance port.
cat > "$fixture/override.yml" <<EOF
services:
  app:
    image: $image
    network_mode: none
    ports: !reset []
EOF
# This fixture accepts only the intended HEAD query and synthetic API key.
# Audit writes are acknowledged locally, never forwarded.
cat > "$fixture/mock.cjs" <<'JS'
const http = require('node:http');
http.createServer((req, res) => {
  if (req.headers.apikey !== process.env.SUPABASE_SECRET_KEY) {
    res.writeHead(401).end();
    return;
  }
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  if (req.method === 'HEAD' && pathname === '/rest/v1/acquisition_requests') {
    res.writeHead(200, { 'Content-Range': '0-0/1' }).end();
    return;
  }
  if (req.method === 'POST' && pathname.startsWith('/rest/v1/')) {
    req.resume();
    res.writeHead(201).end();
    return;
  }
  res.writeHead(404).end();
}).listen(54321, '127.0.0.1');
JS
cat > "$fixture/check.cjs" <<'JS'
const assert = require('node:assert/strict');
(async () => {
  const url = 'http://127.0.0.1:3000/api/preflight';
  const request = (headers = {}) => fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
  assert.equal((await request()).status, 401, 'anonymous denial');
  assert.equal((await request({Authorization: 'Bearer invalid-synthetic'})).status, 401, 'invalid denial');
  const res = await request({Authorization: 'Bearer ' + process.env.PREFLIGHT_SECRET});
  assert.equal(res.status, 200, 'authenticated preflight');
  const data = await res.json();
  assert.equal(data.db_configured, true);
  assert.equal(data.db_reachable, true);
  assert.equal(data.db_credential_source, 'secret');
  console.log('Actual application HTTP preflight: PASS');
})().catch(e => { console.error(e.message); process.exitCode = 1; });
JS
qualify() {
  local id="$1"
  test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$id")" = none
  test "$(docker exec "$id" id -u)" != 0
  test "$(docker inspect --format '{{json .Config.Healthcheck.Test}}' "$id")" = '["CMD","node","/app/preflight-healthcheck.cjs"]'
  docker exec "$id" test -r /app/preflight-healthcheck.cjs
  docker cp "$fixture/mock.cjs" "$id:/tmp/lattice-qa-mock.cjs"
  docker exec -d "$id" node /tmp/lattice-qa-mock.cjs"
  # Wait for the real Next.js server to listen, not merely for container startup.
  local ready=0
  for i in $(seq 1 60); do
    if docker exec "$id" node -e "Promise.all([3000,54321].map(port=>new Promise((resolve,reject)=>{const s=require('node:net').connect(port,'127.0.0.1',()=>{s.end();resolve()});s.on('error',reject)}))).catch(()=>process.exit(1));" >/dev/null 2>&1; then
      ready=1; break
    fi
    sleep 2
  done
  test "$ready" = 1
  docker exec -i "$id" node < "$fixture/check.cjs"
  docker exec "$id" node /app/preflight-healthcheck.cjs
  if docker exec -e PREFLIGHT_SECRET= "$id" node /app/preflight-healthcheck.cjs; then
    echo 'Missing-credential probe unexpectedly succeeded' >&2; exit 1
  fi
  if docker exec -e PREFLIGHT_SECRET=invalid-synthetic "$id" node /app/preflight-healthcheck.cjs; then
    echo 'Invalid-credential probe unexpectedly succeeded' >&2; exit 1
  fi
  local healthy=0
  for i in $(seq 1 60); do
    if [ "$(docker inspect --format '{{.State.Health.Status}}' "$id")" = healthy ]; then
      healthy=1; break
    fi
    sleep 2
  done
  test "$healthy" = 1
  printf 'Container healthcheck: PASS\n'
}
docker run -d --name "$name" --network none --env-file "$fixture/.env" "$image" >/dev/null
qualify "$name"
docker rm -f "$name" >/dev/null
compose up --detach --no-build
qualify "$(compose ps -q app)"
compose down --volumes --remove-orphans
