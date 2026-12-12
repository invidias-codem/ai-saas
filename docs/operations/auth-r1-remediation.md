# AUTH-R1.1 — Supabase backend credential and readiness repair

Status: implementation candidate only. Production key authentication not yet qualified.

- Prefer server-only SUPABASE_SECRET_KEY (sb_secret_). Legacy SUPABASE_SERVICE_ROLE_KEY remains a compatibility input when the modern variable is absent. Invalid modern configuration fails closed; do not silently downgrade. The shared admin client is null in a browser. Preserve the shared default client behavior for existing callers; complete browser/server import separation in a later reviewed slice.
- The protected preflight uses a HEAD query of acquisition_requests.id. The live production catalog confirmed that column exists, service_role has table SELECT, and anon/authenticated have neither table nor column SELECT. No row body is returned. Require SDK SELECT status 200 or 206 as well as no error: pinned postgrest-js 2.108.2 maps a bodyless 404 to 204 without an error. Regression fixtures exercise both normalized statuses and actual SDK transport. The existing audit side effect and preflight authorization contract remain unchanged.
- Fresh CI, independent review and preview verification required. After authorized deployment, configure PREFLIGHT_SECRET server-side and use the Authorization header in a protected operator request. Require db_configured=true, db_reachable=true and db_credential_source=secret; verify anonymous denial and correlate provider logs with the deployment. A 200 is not itself sufficient for all consumers.
- Direct legacy env consumers (workers, scripts, webhooks and other routes) still need inventory and migration. Maintain legacy compatibility until independently qualified. Do not print or revoke keys.
- Separate schema drift: live catalog lacks video_generation_jobs and agent_governance_policies. Gateway logs attributed 2158 recent 404s to video_generation_jobs and 14 to agent_governance_policies. Review the targeted video migration and rollout runbook, verify migration ledger and isolated qualification, and obtain separate production migration authorization. No broad db push.
- Existing query-string preflight callers remain compatible in this slice. Migrate callers to Authorization headers before removing query-secret support. Do not expose preflight secrets in URLs.

No database changes, feature activation, credential rotation or production merge is authorized by this draft.
