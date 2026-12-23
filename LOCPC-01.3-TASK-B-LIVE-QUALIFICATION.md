# LOCPC-01.3 Task B — Isolated Live Qualification Environment

## Infrastructure status

| Component | Status | Notes |
|-----------|--------|-------|
| Docker | INSTALLED BUT UNRESPONSIVE | `docker info` times out (180s+). Supabase Local Development Stack cannot be started. |
| Docker Compose | Present | `docker-compose.yml` defines Mode A app service; requires external Supabase connection. |
| Dockerfile | Present | Node 22-alpine, Next.js standalone output. |

## Missing prerequisites (exact)

The following are required to execute live qualification but **not available** in this offline session:

1. **Docker daemon** — hangs on `docker info`; cannot start Supabase Local Development Stack.
   - Remediation: Repair Docker daemon or provide access to a Docker-capable host.
2. **Clerk development account** — authorized Clerk test-account with publishable + secret keys.
   - Cannot be fabricated; must be obtained from Clerk dashboard.
3. **Isolated Supabase persistence** — either a managed Supabase project or Supabase Local Stack.
   - Requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
   - Must NOT connect to production Supabase (`ozevwhiipwbcvyzkbhib`).
4. **AI provider credentials** — at least one provider key (Google/Anthropic/DeepSeek/NVIDIA) for generation testing.
   - Mocked providers acceptable for most tests; real key needed for provider failure recovery test.
5. **Stripe keys** — `STRIPE_SECRET_KEY`, `STRIPE_EXPERT_PRICE_ID` for entitlement enforcement testing.

## Prepared configuration (not connected to any live service)

### `.env.qualification.example` — synthetic placeholders only

```
DEPLOYMENT_MODE=A
PREFLIGHT_SECRET=qualification-synthetic-secret-do-not-use-in-prod

# Clerk — MUST be replaced with real Clerk development account keys
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_<replace-with-clerk-dev-key>
CLERK_SECRET_KEY=sk_test_<replace-with-clerk-dev-key>

# Supabase — isolated instance only, NEVER production (ozevwhiipwbcvyzkbhib)
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321  # Supabase Local Stack
NEXT_PUBLIC_SUPABASE_ANON_KEY=<replace-with-local-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<replace-with-local-service-role-key>

# AI providers — mocked wherever possible; one real key for failure-recovery test
GOOGLE_API_KEY=<replace-with-test-key-or-mock>
ANTHROPIC_API_KEY=
DEEPSEEK_API_KEY=
NVIDIA_API_KEY=

# Stripe — for entitlement enforcement testing only
STRIPE_SECRET_KEY=sk_test_<replace-with-stripe-test-key>
STRIPE_EXPERT_PRICE_ID=price_<replace-with-test-price-id>

# Qualification-only flags
NEXT_PUBLIC_RAG_ENABLED=true
QUALIFICATION_MODE=true
```

### Supabase Local Stack docker-compose override

Add to `docker-compose.yml` (not committed — Docker unavailable):

```yaml
services:
  supabase:
    image: supabase/postgres:0.152.0
    ports:
      - "54321:54321"
    environment:
      POSTGRES_PASSWORD: postgres
      ANON_KEY: <anon-key>
      SERVICE_ROLE_KEY: <service-role-key>
  studio:
    image: supabase/studio:20250122-...
    ports:
      - "54323:54323"
```

## Qualification test plan (ready to execute once environment is available)

| Test | Component | Method | Credentials |
|------|-----------|--------|-------------|
| Authentication and Genesis entry | Clerk → `/[locale]/weaver/genesis` | Sign-in with Clerk test account | Clerk dev account |
| Workspace and conversation creation | Genesis → Supabase `workspaces`/`conversations` | Create workspace, create note/conversation | Clerk auth + Supabase |
| Multi-turn conversation and persistence | `ChatClient` → `app/api/weaver/conversation/route.ts` | Send multiple messages, verify persistence | Clerk auth + Supabase |
| Document upload and analysis | `app/api/analyze-upload/route.ts` | Upload synthetic file, verify extraction | Clerk auth + Supabase |
| Reopening conversations and memory retrieval | `findOwnedWeaverThread` → `ChatClient` | Reopen conversation, verify history intact | Clerk auth + Supabase |
| Generation dispatch with mocked providers | `dispatchGeneration` | Mock provider responses, verify dispatch | Clerk auth (no provider key needed) |
| Unauthorized workspace denial | `findOwnedWeaverThread` fail-closed | Attempt access to workspace not owned by user | Clerk auth + Supabase |
| Entitlement enforcement | `requireCreationPlan` | Verify free users blocked, premium users allowed | Clerk auth + Stripe test |
| Provider failure recovery | Provider error paths | Simulate provider outage, verify graceful degradation | Mocked provider |
| Mobile and desktop rendering | Genesis + dashboard | Responsive layout check | Clerk auth |

## Offline qualification already complete

- Typecheck: PASS (zero errors)
- Focused tests: 45 passed (security-utils, sprint1-readiness, conversationMemoryRegression, contextFirewall, correctionPatterns, compactor)
- Code review: All authorization boundaries verified statically

## Security constraints observed

- No credentials in logs, commits, or reports ✅
- No production data for destructive testing ✅
- No billable infrastructure provisioned ✅
- Production Supabase (`ozevwhiipwbcvyzkbhib`) NOT connected ✅

## Next step

Once Docker is repaired and Clerk dev account + isolated Supabase are provisioned:
1. Copy `.env.qualification.example` to `.env.local` with real test keys
2. Start Supabase Local Stack via docker-compose
3. Run the qualification test plan above
4. Record results in PR #613
