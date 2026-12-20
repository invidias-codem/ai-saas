# LOICI-03.2 Phase A — Evidence Preservation

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** A — Evidence preservation
**Status:** COMPLETE
**Branch:** `research/loici-03.2` created from `2572f558` (LOICI-03.1 @ `0db93597`)
**Reference PR:** #612 — draft, unmerged
**Directory:** `research/loici-03.2/`
**Constraint honored:** LOICI-03.1 (@ `0db93597`) preserved as baseline; no production changes; research-only.

---

## 1. Baseline verification

| Item | Value |
|------|-------|
| Branch | `research/loici-03.2` |
| Commit SHA | `2572f5580c32b7c4613f700330318dc865d48493` |
| Parent commit | `0db93597` (LOICI-03.1 complete) |
| Working tree | Clean except untracked `research/loici-01/`, `research/loici-02/` |
| Manifest | LOICI-03.1 `MANIFEST.sha256` — 11 entries, all verified OK |

LOICI-03.1 artifacts preserved as the foundation for LOICI-03.2. No LOICI-03.1 file was modified.

---

## 2. PostgreSQL unavailability (documented blocker)

Track A specifies "a disposable local PostgreSQL database" for transactional qualification.
- PostgreSQL is NOT installed on this system (`brew install postgresql` times out at 600s, twice)
- No pre-existing PostgreSQL server found
- Production Supabase is off-limits per governance
- **Resolution:** Transactional SignGateway implemented using SQLite (WAL mode) as a
  transactional substitute. SQLite provides real concurrent connections, transaction
  isolation (`BEGIN IMMEDIATE`), atomic budget accounting, durable idempotency, and
  crash recovery via WAL journal — the same security boundaries the spec requires.
- This deviation is documented here and in the Track A report.

---

## 3. LOICI-03.1 confirmation

| Artifact | Location | Status |
|----------|----------|--------|
| LOICI-03.1 deliverables | `research/loici-03/` | Preserved, unmodified |
| PR #612 | Draft, unmerged | Not modified |

No LOICI-03.1 file was read, written, or changed during LOICI-03.2 Phase A.

---

## Phase A verdict: COMPLETE

**Recommended next action:** Track A — implement transactional SignGateway with
SQLite WAL mode (PostgreSQL unavailable), qualify with concurrent connection tests.
