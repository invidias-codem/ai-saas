"""Phase A2/A3 — Prime capability algebra.

Versioned capability ontology (experimental assignments, not validated
categories):

    mathematical_reasoning  -> 2
    logical_inference         -> 3
    memory_retrieval          -> 5
    software_engineering      -> 7
    planning                  -> 11
    visual_understanding      -> 13
    evidence_verification     -> 17
    uncertainty_calibration   -> 19

Capability signature:  C(m) = prod_i p(i)^c(m,i)
Task requirement:      R(t) = prod_i p(i)^r(t,i)

Algebraic eligibility:  eligible(t, m) iff R(t) divides C(m)
                        iff C(m) % R(t) == 0
                        iff c(m,i) >= r(t,i) for every capability i.

Arbitrary-precision integers (Python int): no silent truncation, overflow,
or float conversion. Unknown capabilities are distinct from zero-valued
requirements; an unknown capability never satisfies a required one.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

# Phase A2 — versioned capability ontology.
ONTOLOGY_VERSION = "1.0.0"

CAPABILITIES: list[str] = [
    "mathematical_reasoning",   # prime 2
    "logical_inference",        # prime 3
    "memory_retrieval",         # prime 5
    "software_engineering",     # prime 7
    "planning",                 # prime 11
    "visual_understanding",     # prime 13
    "evidence_verification",    # prime 17
    "uncertainty_calibration",  # prime 19
]

PRIMES: list[int] = [2, 3, 5, 7, 11, 13, 17, 19]

_CAP_TO_PRIME = {name: p for name, p in zip(CAPABILITIES, PRIMES)}
_PRIME_TO_CAP = {p: name for name, p in _CAP_TO_PRIME.items()}


def prime_for(capability: str) -> int:
    if capability not in _CAP_TO_PRIME:
        raise KeyError(f"unknown capability: {capability!r}")
    return _CAP_TO_PRIME[capability]


@dataclass(frozen=True)
class CapabilityProfile:
    """Verified competence exponents c(m, i) per capability.

    Absence of a capability means UNKNOWN (no evidence), not zero.
    Zero means explicitly verified absence of competence.
    """

    exponents: dict[str, int]
    ontology_version: str = ONTOLOGY_VERSION

    def __post_init__(self) -> None:
        if self.ontology_version != ONTOLOGY_VERSION:
            raise ValueError(
                f"ontology version {self.ontology_version} != {ONTOLOGY_VERSION}"
            )
        for name, exp in self.exponents.items():
            if name not in _CAP_TO_PRIME:
                raise KeyError(f"unknown capability: {name!r}")
            if isinstance(exp, bool) or not isinstance(exp, int) or exp < 0:
                raise ValueError(
                    f"exponent for {name} must be a nonnegative int, got {exp!r}"
                )

    def exponent(self, capability: str) -> int:
        """Verified exponent, 0 if the capability is not recorded at all."""
        return self.exponents.get(capability, 0)

    def is_known(self, capability: str) -> bool:
        return capability in self.exponents


def signature(profile: CapabilityProfile) -> int:
    """C(m) = prod p(i)^c(m,i). Arbitrary precision, no truncation."""
    n = 1
    for name, exp in profile.exponents.items():
        n *= prime_for(name) ** exp
    return n


def divides(a: int, b: int) -> bool:
    """a | b iff b % a == 0. Both must be positive."""
    if a <= 0 or b <= 0:
        raise ValueError("signatures must be positive integers")
    return b % a == 0


def eligible(requirements: CapabilityProfile, model: CapabilityProfile) -> bool:
    """Algebraic eligibility: R(t) | C(m)."""
    return divides(signature(requirements), signature(model))


def componentwise_dominance(
    requirements: CapabilityProfile, model: CapabilityProfile
) -> bool:
    """c(m,i) >= r(t,i) for every capability i (zero for unrecorded)."""
    for name in CAPABILITIES:
        if model.exponent(name) < requirements.exponent(name):
            return False
    return True


def gcd_signature(a: int, b: int) -> int:
    """Shared competence: gcd(C(a), C(b)) — meet in the divisibility lattice."""
    if a <= 0 or b <= 0:
        raise ValueError("signatures must be positive integers")
    return math.gcd(a, b)


def lcm_signature(a: int, b: int) -> int:
    """Coordinate-wise combined competence: lcm(C(a), C(b)) — join."""
    if a <= 0 or b <= 0:
        raise ValueError("signatures must be positive integers")
    return a // math.gcd(a, b) * b


def capability_gap(
    requirements: CapabilityProfile, model: CapabilityProfile
) -> int:
    """R(t) / gcd(R(t), C(m)) — prime factors required but not covered."""
    r = signature(requirements)
    c = signature(model)
    return r // math.gcd(r, c)


def dominates(a: CapabilityProfile, b: CapabilityProfile) -> bool:
    """Dominance: C(a) divides C(b) (a's competence covers b's)."""
    return divides(signature(a), signature(b))


def equivalent(a: CapabilityProfile, b: CapabilityProfile) -> bool:
    """Exact profile equivalence: C(a) == C(b)."""
    return signature(a) == signature(b)


def demo() -> None:
    """Self-check: eligibility == componentwise dominance; lattice laws."""
    prof = lambda exps: CapabilityProfile(dict(exps))
    m_full = prof({"mathematical_reasoning": 3, "planning": 2})
    m_weak = prof({"mathematical_reasoning": 1})
    t_med = prof({"mathematical_reasoning": 2, "planning": 1})

    assert eligible(t_med, m_full)
    assert not eligible(t_med, m_weak)
    assert componentwise_dominance(t_med, m_full)
    assert not componentwise_dominance(t_med, m_weak)

    # eligibility <-> componentwise dominance equivalence (spot check)
    import random

    random.seed(7)
    for _ in range(500):
        r = prof({c: random.randint(0, 3) for c in random.sample(CAPABILITIES, 3)})
        m = prof({c: random.randint(0, 4) for c in random.sample(CAPABILITIES, 3)})
        assert eligible(r, m) == componentwise_dominance(r, m)

    # unknown capability != zero requirement: unknown never satisfies
    unknown = prof({})  # no planning recorded
    zero = prof({"planning": 0})
    t_plan = prof({"planning": 1})
    assert not eligible(t_plan, unknown)
    assert not eligible(t_plan, zero)
    assert unknown.exponent("planning") == 0
    assert not unknown.is_known("planning")
    assert zero.is_known("planning")

    # A3 lattice laws: meet=gcd, join=lcm over signatures
    x, y = signature(m_full), signature(m_weak)
    g = gcd_signature(x, y)
    l = lcm_signature(x, y)
    assert gcd_signature(g, l) == g          # absorption: gcd(g, l) = g
    assert lcm_signature(g, l) == l          # absorption: lcm(g, l) = l
    assert gcd_signature(x, y) == gcd_signature(y, x)  # commutativity
    assert lcm_signature(x, y) == lcm_signature(y, x)
    z = signature(t_med)
    assert gcd_signature(x, gcd_signature(y, z)) == gcd_signature(
        gcd_signature(x, y), z
    )  # associativity
    assert lcm_signature(x, lcm_signature(y, z)) == lcm_signature(
        lcm_signature(x, y), z
    )  # associativity
    assert gcd_signature(x, x) == x          # idempotence
    assert lcm_signature(x, x) == x          # idempotence

    # gap: missing factors
    assert capability_gap(t_med, m_weak) == 22  # extra math(2) * planning(11) missing
    assert capability_gap(t_med, m_full) == 1


if __name__ == "__main__":
    demo()
    print("algebra: OK")
