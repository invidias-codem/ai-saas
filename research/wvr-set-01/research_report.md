# Comparative Research Report — WVR-SET-01 (initial)

**Branch:** `research/wvr-set-01-algebraic-routing`
**Baseline commit:** `f40dc5fbb6525d26de39336d224434d422efc2a5` (verified main)
**Research commit:** uncommitted in working tree (see files below)
**Status:** In progress — H1 verified; H2–H5 untested

## Executed verification
- 24 unit/property/adversarial tests, all PASS (`tests/test_pairing.py`, `tests/test_algebra.py`, `tests/test_adversarial.py`):
  - Cantor pairing round-trip, injectivity, no-collision over [0,40)^3, `unpair(pair(a,b)) == (a,b)`, schema/negative rejection, 5000-case property round-trip.
  - Prime algebra: eligibility == componentwise dominance over 2000 random profiles; unknown != zero; arbitrary precision (`2^(10^7)`); lattice laws (commutativity, associativity, idempotence, absorption) over 500 random triples; gap computation.
  - Adversarial: oversized exponents, unknown capability, invalid integers, zero requirements, stale/insufficient/wrong-ontology evidence, empty candidate set, exhausted capacity, authorization ≠ eligibility.
- 5 initial controlled comparisons executed (benchmarks in `results/`):
  - `comparison_baseline_seed{1,2,3}.json` (noise 0.15, 10 models, 30 tasks)
  - `comparison_harsh-noise-stale_seed{4,5}.json` (noise 0.35, stale evidence, 10 models, 30 tasks)

## Numerical results (summary across seeds)
| Metric | Range observed |
|---|---|
| H1 invariant violations (B4 vs B6 eligibility) | 0 / all seeds |
| Oracle (B9) success rate | 0.867 – 0.933 |
| B4/B5/B6 success rate | 0.800 – 0.867 |
| B7 (algebraic router) success rate | 0.733 – 0.867 |
| B3 (point-estimate, small-sample-inflated) | 0.767 – 0.867 |
| B7 total cost vs B4/B6 | within ~4% (higher, due to failure-probability weighting) |
| B8 abstention rate | 1.00 (abstention cost too low under current weights) |

## Hypothesis status
- H1 (algebraic correctness): **supported** — 0 eligibility discrepancies between vector dominance and prime divisibility across all tested pairs.
- H2–H5: **untested** — requires ablation (E2 scale) and, where authorized, external empirical validation (E3).

## Failed assertions
None.

## Outstanding evidence gaps
- E2 scale experiment not executed (models 4–1,024 x dimensions 4–128 x tasks 100–100,000).
- E3 external validation blocked (no approved datasets; RouterBench/LLMRouterBench/RouteLLM access not authorized).
- H3/H4/H5 require comparative ablations beyond the initial 5-seed run.
- Per-capability evidence resolution lightly exercised (harness keys on first required capability).
- B8 exhaustive batch optimizer capped at 12 tasks; not production-scale.

## Deliverables present
- `spec/phase_a.md` — mathematical specification, proofs, counterexamples (A1–A4)
- `ontology.json` — versioned capability ontology v1.0.0
- `ADR-wvr-set-01.md` — architecture decision record + limitations
- `src/algebraic_routing/{pairing,algebra,evidence,router}.py` — reference implementation
- `datasets/generator.py` — Phase E1 synthetic dataset generator
- `bench/{baselines,harness}.py` — Phase D baselines B0–B9 + Phase F harness
- `tests/{test_pairing,test_algebra,test_adversarial}.py` — 24 tests, all pass
- `results/comparison_*.json` — raw machine-readable benchmark results (5 files)
- `reproduction.md` — reproduction instructions (below)

## Next steps (not authorized to execute here)
- E2 scale experiment and controlled ablations to test H2–H5.
- E3 external empirical validation if datasets authorized.
- Gates G2–G7 before any Decision Plane integration proposal.
- No production integration or training authorization may be inferred from these results.
