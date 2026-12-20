# LOICI-03 Phase A — Evidence Preservation

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** A — Evidence preservation
**Status:** COMPLETE
**Branch:** `research/loici-03` created from `f40dc5fb` (LOICI-02 HEAD)
**Directory:** `research/loici-03/` (new; `src/`, `tests/`, `spec/` subdirs)
**Constraint honored:** LOICI-01 and WVR-SET-01 untouched; no production changes; research-only.

---

## 1. LOICI-02 branch verification

| Item | Value |
|------|-------|
| Branch | `research/loici-02` |
| Commit SHA | `f40dc5fbb6525d26de39336d224434d422efc2a5` |
| Commit message | Merge pull request #607 from invidias-codem/fix/lattice-cli-secret-broker |
| Working tree | Clean except untracked `research/loici-01/` and `research/loici-02/` |
| Manifest | `research/loici-02/MANIFEST.sha256` — 9 files, all verified OK |

All 9 LOICI-02 deliverables verified against their SHA-256 manifest entries (re-digested, all OK). LOICI-02 artifacts preserved as the foundation for LOICI-03.

---

## 2. Discrepancy investigation — local vs remote origin/main

**Discrepancy found:** The local `origin/main` ref was stale (`f40dc5fb`). After `git fetch origin`, the actual remote `origin/main` is `56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d`, 3 commits ahead:

| Commit | Subject | Relevance to LOICI |
|--------|---------|-------------------|
| `478994ae` | Pause Bluesky engagement and live schedules during spam review, retain feed ingestion | None (social connector) |
| `07fa75bf` | Establish participation by invitation across social connectors with Bluesky as reference | None (social connector) |
| `56398f4c` | Merge pull request #609 (Bluesky engagement hold) | None (merge commit) |

**Ancestry:** `f40dc5fb` IS a direct ancestor of `56398f4c` (clean linear history, no divergence). The 3 commits are unrelated Bluesky social-connector changes — no impact on LOICI document/signature work.

**Local `main`:** `80c49ad6` — diverged from both `f40dc5fb` and `56398f4c`. Not used as a reference point (per isolated-research-workflow skill: branch from verified remote SHA, never unstaged local checkout).

**Resolution:** Discrepancy is benign (stale local ref + unrelated upstream commits). No action required beyond documenting it here. LOICI-03 branches from `f40dc5fb` (LOICI-02 HEAD) to preserve LOICI-02 as the direct foundation.

---

## 3. LOICI-01 and WVR-SET-01 confirmation

| Artifact | Location | Status |
|----------|----------|--------|
| LOICI-01 deliverables | `research/loici-01/01-05-*.md` | Untracked, unmodified |
| WVR-SET-01 branch | `research/wvr-set-01-algebraic-routing` @ `0c9f9c7e` | Untouched |
| PR #610 (WVR-SET-01) | Draft, unrelated | Not modified |

No LOICI-01 or WVR-SET-01 file was read, written, or changed during LOICI-03 Phase A.

---

## 4. Reconciliation against current origin/current main

`git fetch origin` performed. `origin/main` = `56398f4c`. LOICI-02 baseline `f40dc5fb` is a clean ancestor. Reconciliation complete: LOICI-02 is sound against current origin/main; 3 unrelated upstream commits do not affect LOICI scope.

---

## 5. Isolated branch and directory

- **Branch:** `research/loici-03` created from `f40dc5fb` (LOICI-02 HEAD)
- **Directory:** `research/loici-03/` with `src/`, `tests/`, `spec/` subdirectories
- **Working tree:** Clean except untracked `research/loici-01/`, `research/loici-02/`, `research/loici-03/`

---

## Phase A verdict: COMPLETE

**Evidence references:**
- `git rev-parse HEAD` on `research/loici-03` → `f40dc5fbb6525d26de39336d224434d422efc2a5`
- `git rev-parse origin/main` → `56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d`
- `git log --oneline f40dc5fb..origin/main` → 3 Bluesky commits (unrelated)
- `git merge-base --is-ancestor f40dc5fb origin/main` → YES
- LOICI-02 manifest: `research/loici-02/MANIFEST.sha256` (9 files, all OK)
- LOICI-01: `research/loici-01/` untracked, unmodified
- WVR-SET-01: `0c9f9c7e8612d43b40834f23aff01f60cb800f04`, untouched

**Recommended next action:** Phase B — implement the Sign Gateway reference implementation (mock provider) under `research/loici-03/src/`, with tests under `research/loici-03/tests/`.

---

## LOICI-03.1 Phase A — Evidence Reconciliation (independent review)

**Baseline:** `research/loici-03` @ `0db93597` (LOICI-03 Phases A–F complete)
**PR:** #612 — draft, unmerged
**Independent reproduction results:**
- All 32 tests pass (25 Sign Gateway authorization/isolation + 7 document generation feasibility)
- All 11 MANIFEST.sha256 entries verified OK
- Synthetic E2E demonstration executes end-to-end (labeled non-binding prototype)
- Existing research conclusions and governance boundaries preserved

**Manifest count correction:** `05-updated-commercial-readiness.md` manifest count corrected from 10 to 11 entries.

**Preserved:** LOICI-01 (`research/loici-01/`) and WVR-SET-01 (`research/wvr-set-01-algebraic-routing`) remain untouched. PR #612 remains in draft, not merged. All five commercial readiness gates remain unsatisfied.

**LOICI-03.1 Phase A verdict: COMPLETE**
