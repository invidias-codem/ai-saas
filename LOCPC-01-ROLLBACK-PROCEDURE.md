# LOCPC-01 — Rollback Procedure (Squash Merge)

**Program:** LOCPC-01 — Lattice OS Core Product Consolidation
**Branch:** `feat/locpc-01-core-consolidation`
**Baseline:** origin/main `56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d`
**PR:** #613 (draft, not merged)

---

## Rollback strategy: squash merge

PR #613 contains 12 documentation and test-harness commits. Rather than maintaining a
fragile, manually enumerated revert list that drifts with every new commit, the rollback
uses a **squash merge**:

1. When approved, PR #613 is squash-merged into `main` as a **single commit**
2. Rollback is a single `git revert` of that squash commit

## Rollback: restore baseline `56398f4c`

```bash
# After squash merge produces commit <squash-sha> on main:
git checkout main
git revert --no-commit <squash-sha>
git commit -m "revert(locpc-01): restore origin/main baseline 56398f4c"
```

## Why squash merge for rollback

| Manual revert list | Squash merge revert |
|--------------------|---------------------|
| Must be updated on every new commit | Single commit, never drifts |
| 12 revert operations | 1 revert operation |
| Error-prone ordering | Single atomic change |
| Documentation maintenance burden | Zero maintenance |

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
