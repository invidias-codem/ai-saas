# ADR-wvr-set-01 — Algebraic Cognitive Routing Research (isolated, experimental)

## Status
Proposed. Research-only. No production integration, training change, or deployment authorized.

## Context
WVR-SET-01 asks whether algebraic constructs (Cantor pairing, prime factorization,
lattice/divisibility, combinatorial optimization) can improve model selection,
capability matching, and task assignment for the Weaver / Lattice OS Decision Plane,
using empirically demonstrated capabilities rather than assumed intelligence.

## Decision
Build an **isolated research reference implementation** under
`research/wvr-set-01/`, implemented in stdlib Python, with **no imports from or
modifications to production code** (`lib/ucol/routing/`, `lib/llm/`, etc.).
Production routing (`lib/ucol/routing/decision.ts`, `providerResolver.ts`) is left
untouched. This is a mathematical benchmarking experiment, not a router candidate.

## Options considered

| Option | Assessment |
|--------|------------|
| Prototype directly in `lib/ucol/routing/` (TypeScript) | Rejected — would couple experimental math to production routing and risk production import paths. |
| Pure paper specification, no code | Rejected — spec requires an executable reference harness and executed comparisons. |
| Isolated stdlib-Python research package | Selected — arbitrary-precision integers natively, no new dependencies, deterministic, fully testable. |

## Requirements satisfied (Phase A–F, partial)
- A1 Cantor pairing: exact integer math, `isqrt`-based decode, no float, recursive fixed-schema vector encoding, round-trip + injectivity tests.
- A2 Prime capability algebra: versioned ontology (v1.0.0), C(m)/R(t) signatures, eligibility = R(t)\|C(m) = componentwise dominance, arbitrary precision, unknown != zero.
- A3 Comparison algebra: gcd/lcm/gap/dominance/equivalence; divisibility lattice laws verified (commutativity, associativity, idempotence, absorption).
- A4 Structural correspondence: specified; five relations (structural/semantic/similar-requirements/comparable-difficulty/equivalent-performance) explicitly distinguished and not assumed interchangeable.
- B: Versioned capability evidence contract with Wilson-score uncertainty, pre-registered qualification criteria, small-sample-resistant qualification (no qualify-on-average-score-alone), discrete monotonic level mapping.
- C: Deterministic router — validate schema, resolve qualified evidence, algebraic eligibility, independent authorization gate, optimize (alpha*cost + beta*latency + gamma*failure), auditable decision; abstains on insufficient evidence, fails closed on missing info; eligibility grants no execution authority.
- D: Baselines B0-B8 implemented; B9 offline oracle uses hidden outcomes for retrospective measurement only.
- E1: Deterministic synthetic dataset generator (specialized/general-purpose/noisy/stale/overlapping/incomparable/missing-capability/OOD/resource-constrained/conflicting-objective environments).
- F: Benchmark harness with success rate, abstention, cost, regret vs oracle; initial comparisons executed across 5 seeds/environments; raw machine-readable results in `results/`.
- G: Adversarial qualification tests (overflow/oversized exponents, unknown capabilities, invalid integers, zero requirements, incompatible ontology, stale/insufficient evidence, empty candidate set, exhausted capacity, authorization ≠ eligibility).

## Results (initial controlled comparisons, not production evidence)
- H1 (algebraic correctness): 0 violations — B4 vector dominance and B6 prime-divisibility produce identical eligibility on all tested (task, model) pairs.
- B7 (algebraic, uncertainty-aware router) tracks B4/B6 cost within ~4% while incorporating failure probability.
- B3 (highest point estimate, small-sample-inflated) underperforms B4/B6 in harsher environments (e.g. 0.767 vs 0.833 success), demonstrating the qualification-design point.
- B8 abstains 100% under default abstention cost — confirms the spec warning that abstention cost/min-coverage must be pre-registered to avoid artificial rejection.
- H2–H5 (representational efficiency, routing performance, structural generalization, compositional coordination) NOT yet tested — requires broader ablation and scale experiments (E2/E3).

## Limitations (engineering handoff)
- Evidence contract keys on a single capability per model in the harness; per-capability evidence resolution exists in the router but is lightly exercised.
- B8 batch assignment uses exhaustive enumeration (capped at 12 tasks) — not a production-scale optimizer.
- No floating-point anywhere in pairing/algebra; Wilson interval uses `math.sqrt` only for evidence intervals.
- macOS-only keychain is NOT part of this research (that was SEC-CLI-01.2, already merged via PR #607).
- E2 scale experiment (models up to 1,024 x dims up to 128 x tasks up to 100,000) NOT executed — do not claim.
- E3 external empirical validation (RouterBench / LLMRouterBench / RouteLLM) NOT executed — no approved datasets; blocked pending authorization.
- Results are synthetic; no actual language-model evaluation performed.

## Baseline commit
`f40dc5fbb6525d26de39336d224434d422efc2a5` (verified main, PR #607 merged).
Branch: `research/wvr-set-01-algebraic-routing`.

## Disposition
Research in progress. No hypothesis confirmed beyond H1. Do not integrate into the Decision Plane until Phase G adversarial boundaries, E2 scale, and (if authorized) E3 external validation are complete, and gates G0-G7 are satisfied.
