# LOICI-01 Phase C — Architecture Decision Records

**Scope:** Provider-independent capability registry integrated with UCOL and the Lattice Native Connector Framework. Research/design only — no production changes, no competing orchestration layer.

## ADR C-1 — Capability registry: provider facade, not orchestration engine

### Context
LOICI-01 evaluates commercial open-source capabilities (Phase B) for potential integration into Weaver/Lattice OS. The registry must expose these capabilities to Weaver without duplicating existing infrastructure or replacing the Decision Plane.

### Decision
The capability registry is a **provider facade + metadata catalog**, not an orchestrator. It:
- Registers capability providers (each a thin adapter over an external capability: e-signature, presentation gen, browser automation, etc.).
- Stores capability metadata (name, version, provider, license, tenant-scope, credential reference, cost model, health).
- Resolves a capability request to a provider and returns an invocation contract (endpoint, auth method, input/output schema).
- Does **not** own execution state, scheduling, retries, or routing decisions beyond provider selection.

### Rationale
- The Decision Plane (`lib/ucol/runtimeBridge`, `lib/ucol/agentRouter`) remains the independent authorization authority — it decides whether a capability may be invoked for a tenant, based on entitlement/budget.
- Existing infrastructure (Inngest + cron for scheduling, Trigger.dev task workers for execution, Supabase for state) is reused; the registry does not reimplement scheduling or durable execution.
- No competing orchestration layer is introduced; providers are invoked through the existing UCOL tool/execution path.

### Consequences
- Adding a capability = register provider metadata + write a thin provider adapter (HTTP client + schema mapping), not build a new orchestration subsystem.
- The registry itself holds no long-lived workflow state; it delegates to existing durable stores.

---

## ADR C-2 — Integration with UCOL and Native Connector Framework

### Context
UCOL (`lib/ucol/`) is the Unified Context Orchestration Layer. The Lattice Native Connector Framework (`packages/lattice-mcp-local`, `lattice-mcp-remote`) provides MCP stdio + remote HTTP adapters.

### Decision
The registry plugs into UCOL as a **provider source** and into the connector framework as **MCP-adaptable providers**:
- Each registered capability provider exposes a MCP-compatible interface (stdio for local, HTTP for remote) so the Native Connector Framework can surface it to agents without Weaver-specific glue.
- UCOL's `toolRegistry`/`toolExecutor` resolves capability calls through the registry's invocation contract.
- `RuntimeBridge` retains billing + credit enforcement + graceful degradation around every registry-backed invocation.

### Rationale
- Reuses the MCP adapter pattern already in `lattice-mcp-local`/`lattice-mcp-remote` rather than inventing a new connector protocol.
- Keeps provider-specific concerns (auth, rate limits, schemas) inside provider adapters, not UCOL core.

### Consequences
- Providers that cannot expose a MCP interface need a thin wrapper; this is expected and contained to the adapter layer.
- The registry does not replace UCOL's model routing or context assembly.

---

## ADR C-3 — Decision Plane remains the authorization authority

### Context
The authorization boundary prohibits production merges/credential changes without separate authorization. The registry must not bypass the Decision Plane.

### Decision
Every capability invocation flows through the Decision Plane:
1. UCOL resolves intent → registry selects provider → returns invocation contract.
2. Decision Plane checks tenant entitlement, credit budget, and authorization policy BEFORE invocation.
3. Decision Plane records the authorization decision (auditable) and enforces budget (credit deduction) pre/post invocation.
4. If unauthorized or over budget, invocation is rejected with a typed failure; no provider call is made.

The registry is **never** consulted for authorization — it only provides metadata and invocation contracts.

### Rationale
- Preserves the Decision Plane as the independent authority (requirement).
- Provides a single auditable authorization point across all capabilities, including third-party ones.

### Consequences
- Providers cannot be invoked directly by clients; all calls route through UCOL + Decision Plane.
- Latency added by the authorization check is accepted as a safety property.

---

## ADR C-4 — Required capability properties

Each registered capability provider must implement/enforce:

| Property | Requirement | Enforced by |
|----------|-------------|-------------|
| Tenant isolation | Provider access scoped per tenant; no cross-tenant data leakage | Provider adapter + Decision Plane |
| Credential brokering | Provider credentials stored as opaque refs via credential broker (`lib/credentials/credential-broker-client.ts`), no raw-key readback to clients | Credential broker |
| Deterministic execution | Same input + same schema → same output contract; side effects declared and idempotency-keyed | Provider adapter |
| Auditable authorization | Every allow/deny recorded with tenant, capability, timestamp, reason | Decision Plane |
| Idempotency | Idempotency-Key support on state-changing provider calls; duplicates return cached result | Provider adapter (BILLING.md pattern) |
| Budget enforcement | Credit deduction enforced pre/post invocation; degraded mode when out of budget | Decision Plane / RuntimeBridge |
| Authenticated events | Every invocation emits an authenticated event (tenant + actor + capability + outcome) | UCOL observability / langfuse trace |
| Persistent workflow state | Workflow state persisted in existing Supabase store (not registry memory) | Existing durable stores |

### Rationale
- These are non-negotiable for commercial integration; they map to existing Weaver primitives where possible (credential broker, BILLING.md idempotency, Supabase state).

### Consequences
- Providers lacking idempotency or tenant isolation must be wrapped to provide them before registration.

---

## ADR C-5 — What is explicitly NOT built

- No new durable execution / scheduling engine (Inngest + cron + Trigger.dev already exist).
- No new authorization engine (Decision Plane is authoritative).
- No new credential store (credential broker exists).
- No new event bus / workflow state store (Supabase + existing observability exist).
- No production migrations, credential changes, paid provider commitments, or dependency adoption (authorization boundary).

### Rationale
- Avoids duplicating infrastructure (LOICI-01 constraint) and avoids a competing orchestration layer.

## Integration points (existing Weaver primitives, reused not duplicated)

| Concern | Existing primitive | File / path |
|---------|-------------------|-------------|
| Authorization authority | Decision Plane / RuntimeBridge | `lib/ucol/runtimeBridge.ts`, `lib/ucol/agentRouter.ts` |
| Tool/execution path | toolRegistry + toolExecutor | `lib/ucol/toolRegistry.ts`, `lib/ucol/toolExecutor.ts` |
| Scheduling / durable execution | Inngest + cron + Trigger.dev tasks | `lib/inngest/`, `app/api/inngest/`, `src/trigger/` |
| Credential brokering | Credential broker (TS client + native) | `lib/credentials/credential-broker-client.ts`, `src-tauri/credential-broker/` |
| Connectors | MCP local + remote adapters | `packages/lattice-mcp-local/`, `packages/lattice-mcp-remote/` |
| Billing / entitlement | Credit spend + entitlements | `BILLING.md`, `lib/budget/`, `lib/entitlements/documents.ts`, `lib/subscription/credits` |
| Persistent state | Supabase (memories, conversations, migrations) | `supabase/migrations/` |
| Observability / audited events | langfuse trace + post-generation pipeline | `lib/ucol/postGenerationPipeline.ts` |

## Registry data model (conceptual, not implemented)

```text
capability_registry:
  capability_id, name, provider_name, provider_ref (opaque credential),
  license, version, schema (input/output), endpoint, auth_method,
  tenant_scoped (bool), cost_model, health_status, registered_at

capability_invocation_contract:
  capability_id, endpoint, method, headers, input_schema, output_schema,
  idempotency_required (bool), budget_code, decision_plane_gate (bool)
```

This model is documented only; no schema migration or code is introduced by this review.

## Status
Proposed / documentation only. No runtime qualification or authorization to enable production. All gates require maintainer acceptance and separate authorization before production use.
