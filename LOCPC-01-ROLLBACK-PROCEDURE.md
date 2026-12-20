# LOCPC-01 — Rollback Procedure (All Twelve Commits)

**Program:** LOCPC-01 — Lattice OS Core Product Consolidation
**Branch:** `feat/locpc-01-core-consolidation`
**Baseline:** origin/main `56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d`
**PR:** #613 (draft, not merged)

---

## Commit history (baseline → HEAD)

| # | Commit | Description | Type |
|---|--------|-------------|------|
| 1 | `56398f4c` | origin/main — Merge PR #609 (Bluesky engagement hold) | Baseline |
| 2 | `72c9c558` | fix(locpc-01): eliminate duplicate user turn in stored conversation history | Source fix |
| 3 | `7b802d9d` | fix(locpc-01): Phase C Weaver experience — Stripe entitlement cache + conversation recovery | Source fix |
| 4 | `b7c7b373` | docs(locpc-01): add Phases D-E memory/continuity + UCOL/generation audit | Documentation |
| 5 | `bdb45daa` | fix(locpc-01.2): restore entitlement enforcement and workspace isolation | Source fix (reverts cache + fail-open workspace) |
| 6 | `c5b3e4cf` | docs(locpc-01.3): add Task B isolated live qualification environment documentation | Documentation |
| 7 | `b782b3fc` | docs(locpc-01.3): add Task C core user journey qualification and mutation guard test | Documentation + test |
| 8 | `ec8d0650` | docs(locpc-01.3): finalize evidence reconciliation — rollback procedure, corrected CI results, updated reports | Documentation |
| 9 | `466f4c56` | docs(locpc-01.3): add blocker report and live qualification test script | Documentation |
| 10 | `a087ea21` | docs(locpc-01.4): qualify closure corrections — rollback procedure, corrected CI results | Documentation |
| 11 | `b27b436a` | docs(locpc-01.4): qualify closure — harden script, add pg dependency | Documentation |
| 12 | `98559555` | docs(locpc-01.4): fix qualification harness defects | Documentation |

## Rollback: restore baseline `56398f4c`

To roll back the entire PR to origin/main baseline, revert commits 12→2 in reverse order:

```bash
# From the feat/locpc-01-core-consolidation branch
git revert --no-commit 98559555
git revert --no-commit b27b436a
git revert --no-commit a087ea21
git revert --no-commit 466f4c56
git revert --no-commit ec8d0650
git revert --no-commit b782b3fc
git revert --no-commit c5b3e4cf
git revert --no-commit bdb45daa
git revert --no-commit b7c7b373
git revert --no-commit 7b802d9d
git revert --no-commit 72c9c558
git commit -m "revert(locpc-01): restore origin/main baseline 56398f4c"
```

Or as a single squashed revert:

```bash
git revert --no-commit 72c9c558..98559555
git commit -m "revert(locpc-01): restore origin/main baseline 56398f4c"
```

## What each revert restores

| Reverted commit | What is restored |
|-----------------|------------------|
| `98559555` | Removes qualification harness fixes — database isolation abort, RLS separate client, cleanup failure escalation |
| `b27b436a` | Removes hardened qualification script + pg devDependency |
| `a087ea21` | Removes qualify closure corrections — rollback procedure, corrected CI results |
| `466f4c56` | Removes blocker report + live qualification test script |
| `ec8d0650` | Removes finalized evidence reconciliation, rollback procedure, corrected CI results |
| `b782b3fc` | Removes Task C core journey static verification doc + mutation guard test |
| `c5b3e4cf` | Removes Task B live qualification environment documentation |
| `bdb45daa` | Restores Stripe entitlement cache in `creationPlan.ts`; restores fail-open `findOwnedWeaverThread` (workspace-less recovery) |
| `b7c7b373` | Removes Phases D-E memory/continuity + UCOL/generation audit docs |
| `7b802d9d` | Removes Phase C integration inventory doc + conversationMemoryRegression test |
| `72c9c558` | Restores duplicate user turn append in `conversationEngine.ts` |

## Safety notes

- **No schema migrations** were introduced in any commit — rollback requires no migration reversal
- **No production deploys** were made — rollback is purely a git operation on the feature branch
- **No paid external calls** were made — no credential rotation or provider deauthorization needed
- **PR #613 remains in draft** — reverting the branch does not affect the PR until a new push overwrites it
- **Feature freeze preserved** — no new capabilities introduced in any commit

## Verification after rollback

```bash
# Confirm branch matches baseline
git rev-parse feat/locpc-01-core-consolidation
# Expected: 56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d

# Confirm typecheck passes at baseline
NODE_OPTIONS='--max-old-space-size=8192' npx tsc --noEmit --skipLibCheck --project tsconfig.build.json

# Confirm focused tests pass at baseline
npx jest __tests__/security/security-utils.test.ts __tests__/readiness/sprint1-readiness.test.ts --passWithNoTests
```
