# AUTH-R1.1 — Supabase backend credential and readiness repair

Status: implementation candidate only. Production key authentication not yet qualified.

- Prefer server-only SUPABASE_SECRET_KEY (sb_secret_). Legacy SUPABASE_SERVICE_ROLE_KEY remains a compatibility input when the modern variable is absent. Invalid modern configuration fails closed; do not silently downgrade. The shared admin client is null in a browser. Preserve the shared default client behavior for existing callers; complete browser/server import separation in a later reviewed slice.
- The protected preflight uses a HEAD query of acquisition_requests.id. The live production catalog confirmed that column exists, service_role has table SELECT, and anon/authenticated have neither table nor column SELECT. No row body is returned. Require SDK SELECT status 200 or 206 as well as no error: pinned postgrest-js 2.108.2 maps a bodyless 404 to 204 without an error. Regression fixtures exercise both normalized statuses and actual SDK transport. The existing audit side effect and preflight authorization contract remain unchanged.
- Fresh CI, independent review and preview verification required. Before authorized deployment, configure PREFLIGHT_SECRET server-side and use the Authorization header in a protected operator request. Require db_configured=true, db_reachable=true and db_credential_source=secret; verify anonymous denial and correlate provider logs with the deployment. A 200 is not itself sufficient for all consumers.
- Direct legacy env consumers (workers, scripts, webhooks and other routes) still need inventory and migration. Maintain legacy compatibility until independently qualified. Do not print or revoke keys.
- Separate schema drift: live catalog lacks video_generation_jobs and agent_governance_policies. Gateway logs attributed 2158 recent 404s to video_generation_jobs and 14 to agent_governance_policies. Review the targeted video migration and rollout runbook, verify migration ledger and isolated qualification, and obtain separate production migration authorization. No broad db push.
- Existing query-string preflight callers have been migrated to Authorization Bearer headers: Dockerfile HEALTHCHECK, docker-compose.yml healthcheck, and scripts/lattice-cli/lattice_cli/health.py. Query-string (?secret=) authentication is rejected by the preflight endpoint. Do not expose preflight secrets in URLs.

No database changes, feature activation, credential rotation or production merge is authorized by this draft.

## AUTH-QA-01.2A — Health-check credential transport

- Docker and Compose invoke the same fixed Node probe, reading PREFLIGHT_SECRET at runtime from the container environment. The probe requires HTTP 200, refuses redirects and times out after eight seconds; no secret is interpolated into health-check arguments or URLs. The container must already have the runtime environment variable configured.
- The CLI accepts --secret-stdin or the PREFLIGHT_SECRET environment variable. The legacy --secret/-s flag is rejected without echoing its value; migrate automation to stdin. The loopback client does not follow redirects or use proxy environment settings.
- Example from an approved macOS Keychain: `security find-generic-password -s PREFLIGHT_SECRET -a operator -w | lattice health check --secret-stdin`. Never pass the credential as an argument, enable tracing, or log request headers.
- This change removes credential duplication in health-check command metadata and argv. It does not hide runtime environment variables from authorized Docker/host administrators, process-environment readers or Compose env_file rendering. Protect the runtime environment and do not share unredacted inspect/config output. Prefer stdin for CLI operator authentication.
- Before merge, independently qualify the exact candidate using disposable containers, synthetic credentials, delayed process inspection, CLI tests and fresh CI. Deployment readiness is separate from post-deployment authentication qualification. After authorized deployment, verify the exact commit, anonymous denial and protected modern-key probe; contain or roll back on failure.

## AUTH-QA-01.2D — Workspace-aware container build

The previous dependency stage copied only the root manifest and lockfile, omitting workspace configuration, manifests and patches. Install and build in the same full-workspace stage using the pinned pnpm version and frozen lockfile. The dedicated container workflow uses synthetic configuration and network-isolated runtime fixtures; it does not publish or deploy. The image and actual HTTP preflight remain unqualified until the exact-candidate workflow executes successfully. The existing healthcheck and credential-transport boundaries are unchanged.
