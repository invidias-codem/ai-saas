# Phase A — Mathematical Reference Specification

**WVR-SET-01 — Algebraic Cognitive Routing and Intelligence Benchmarking**
Baseline commit: `f40dc5fbb6525d26de39336d224434d422efc2a5` (verified main, PR #607 merged)
Branch: `research/wvr-set-01-algebraic-routing`
Implementation: `research/wvr-set-01/src/algebraic_routing/` (stdlib Python, isolated from production imports)

---

## A1. Natural-number correspondence (Cantor pairing)

### Definition

For nonnegative integers `a, b`:

```
P(a, b) = ((a + b)(a + b + 1)) // 2 + b
```

### Properties

1. **Bijection** `N0 × N0 -> N0`. Cantor's pairing function is a bijection;
   every nonnegative integer has exactly one preimage pair.
2. **Exact integer arithmetic**. `//` is integer division; `(s)(s+1)` is always
   even, so the division is exact with no remainder and no floating point.
3. **Deterministic decoding**. `unpair(z)` recovers `(a, b)` via
   `w = (isqrt(8z + 1) - 1) // 2`, `y = z - w(w+1)/2`, `x = w - y`, using
   `math.isqrt` only — no floating-point inversion.
4. **Recursive fixed-schema vector encoding**. For schema dimension `n`:

   ```
   encode([v1, ..., vn]) = P(v1, P(v2, ... P(vn-1, vn)...))
   ```

   with `encode([]) = 0`. Decoding unpairs exactly `n` times. Tuple
   dimensionality and schema version are explicit in `VectorSchema`.

### Anti-claim

Numerical proximity between paired identifiers is **not** semantic similarity.
`P(a,b)` and `P(a,b+1)` are adjacent integers but encode unrelated pairs.

### Proof (injectivity)

Fix `w = a + b`. Then `P(a,b) = w(w+1)/2 + b` with `0 <= b <= w`, so the
range for a fixed `w` is `[w(w+1)/2, w(w+1)/2 + w]`, and consecutive `w`
ranges are contiguous and non-overlapping. Given `z`, `w` is the unique
integer with `w(w+1)/2 <= z < (w+1)(w+2)/2`, recoverable exactly via
`isqrt`; then `b = z - w(w+1)/2` and `a = w - b`. Hence `unpair(pair(a,b)) =
(a,b)` and distinct pairs map to distinct integers.

### Tests

`tests/test_pairing.py`: round-trip (small/large/property), injectivity over
`[0,40)^3` (no collisions), `unpair(pair(a,b)) == (a,b)`, schema-mismatch and
negative-input rejection. All pass.

---

## A2. Prime capability algebra

### Versioned capability ontology (v1.0.0 — experimental, not validated)

| Capability             | Prime |
|------------------------|-------|
| mathematical_reasoning | 2     |
| logical_inference      | 3     |
| memory_retrieval       | 5     |
| software_engineering   | 7     |
| planning               | 11    |
| visual_understanding   | 13    |
| evidence_verification  | 17    |
| uncertainty_calibration| 19    |

### Signatures

- Model capability signature: `C(m) = prod_i p(i)^c(m,i)`
- Task requirement signature: `R(t) = prod_i p(i)^r(t,i)`

where `c(m,i)` / `r(t,i)` are nonnegative integer exponents (verified
competence / required level). Arbitrary-precision Python integers: no silent
truncation, overflow, or float conversion.

### Eligibility

```
eligible(t, m)  iff  R(t) divides C(m)
                iff  C(m) % R(t) == 0
                iff  c(m,i) >= r(t,i) for every capability i
```

### Unknown vs zero

- **Unknown** (capability absent from the profile): no evidence. Never
  satisfies a positive requirement.
- **Zero** (exponent explicitly 0): verified absence of competence. Also does
  not satisfy a positive requirement.
They are extensionally equal in exponent value (both 0) but intensionally
distinct (one is "no evidence", one is "evidence of absence"); the profile
tracks `is_known(capability)` separately.

### Anti-claim

Persisting secrets or signatures in plaintext is out of scope here; signatures
are public capability encodings, not credentials (cf. SEC-CLI-01.2 remediation
in `scripts/lattice-cli`).

---

## A3. Capability comparison algebra

### Operations

| Operation              | Formula                                  | Lattice role       |
|------------------------|------------------------------------------|--------------------|
| Shared competence      | `gcd(C(a), C(b))`                        | meet               |
| Combined competence    | `lcm(C(a), C(b))`                        | join               |
| Task capability gap    | `R(t) / gcd(R(t), C(m))`                 | missing prime factors |
| Dominance              | `C(a) divides C(b)`                      | order predicate    |
| Exact equivalence      | `C(a) == C(b)`                           | equality           |

### Lattice under divisibility

`(N+, |)` is a lattice: `a <= b` iff `a | b`, with `meet = gcd`, `join = lcm`.
Divisibility is reflexive, antisymmetric, transitive. For all `x, y`:

- **Commutativity**: `gcd(x,y) = gcd(y,x)`, `lcm(x,y) = lcm(y,x)`
- **Associativity**: `gcd(x, gcd(y,z)) = gcd(gcd(x,y), z)` (likewise lcm)
- **Idempotence**: `gcd(x,x) = x`, `lcm(x,x) = x`
- **Absorption**: `gcd(x, lcm(x,y)) = x`, `lcm(x, gcd(x,y)) = x`

### Equivalence to componentwise dominance

`eligible(t,m)` (prime divisibility) is equivalent to
`c(m,i) >= r(t,i) for all i` (componentwise capability dominance). Any
discrepancy between a vector-dominance implementation and a prime-divisibility
implementation is a correctness defect (B4 vs B6 must agree).

### Tests

`tests/test_algebra.py`: eligibility == dominance (2000 random cases), unknown
vs zero distinction, arbitrary precision (`2^(10^6)`), lattice laws over 500
random triples, gap computation, dominance/equivalence. All pass.

---

## A4. Dedekind-inspired structural correspondence

### Definitions

- `f: task -> capability requirement vector` (a representation function).
- Structural equivalence: `t1 ~ t2 iff f(t1) = f(t2)` — equality of the
  requirement representation, nothing more.

### Five relations that must NOT be assumed interchangeable

| Relation | Meaning | Determined by |
|----------|---------|---------------|
| Structural equivalence | `f(t1) = f(t2)` | the representation `f` |
| Semantic equivalence | same meaning / intent | task content, not `f` |
| Similar requirements | overlapping requirement vectors | vector distance / overlap |
| Comparable difficulty | same hardness to solve | empirical performance |
| Equivalent observed model performance | same success rate on models | evaluation outcomes |

### Positive examples (structurally equivalent under f)

1. **Renamed variables**: "Solve 2x + 3 = 7 for x" vs "Solve 2y + 3 = 7 for y"
   → same `f` (algebraic linear solve, requirement `mathematical_reasoning:1`).
2. **Reordered instructions**: "Read the file, then summarize" vs "Summarize
   after reading the file" → same `f` (`memory_retrieval:1`, `logical_inference:1`).
3. **Paraphrased arithmetic**: "What is 2 + 2?" vs "Compute the sum of two and two"
   → same `f` (`mathematical_reasoning:1`).

### Negative examples (structurally equivalent ≠ semantically/empirically equivalent)

1. **Changed constraints**: "Sort a list" vs "Sort a list in O(n log n) worst
   case" → different `f` (additional `software_engineering` constraint) even
   though semantically similar.
2. **Superficially similar, different requirements**: "Write a poem about
   recursion" vs "Write a recursive function to compute factorial" → same
   surface topic (recursion) but different `f` (creative writing vs
   `software_engineering` + `mathematical_reasoning`).
3. **Structurally equivalent but different performance**: two tasks with the
   same `f` may have different observed success rates on a given model
   (equivalent observed performance does not follow from structural
   equivalence).

### Consequence for routing

Routing eligibility must use `f` (structural requirements) only; semantic
similarity, difficulty, and observed performance are separate signals and must
not be substituted for `f` without explicit, versioned justification.

---

## Phase A status

- A1 Cantor pairing: implemented, tested (round-trip, injectivity, no float).
- A2 Prime capability algebra: implemented, tested (eligibility == dominance,
  unknown vs zero, arbitrary precision).
- A3 Comparison algebra: implemented, tested (gcd/lcm/gap/dominance/equivalence,
  lattice laws: commutativity, associativity, idempotence, absorption).
- A4 Structural correspondence: specified above; no code (analysis only).
- Evidence contract (Phase B) and routing engine (Phase C) are next.
