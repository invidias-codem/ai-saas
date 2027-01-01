"""Phase A2/A3 tests — prime capability algebra.

Covers: eligibility <-> componentwise dominance equivalence, unknown vs
zero-valued capability distinction, gcd/lcm/gap, and the divisibility
lattice laws (commutativity, associativity, idempotence, absorption).
"""

from __future__ import annotations

import random
import unittest

from algebraic_routing.algebra import (
    CAPABILITIES,
    CapabilityProfile,
    capability_gap,
    componentwise_dominance,
    dominates,
    eligible,
    equivalent,
    gcd_signature,
    lcm_signature,
    signature,
)


def rand_profile(rng: random.Random, max_exp: int = 4) -> CapabilityProfile:
    k = rng.randint(0, len(CAPABILITIES))
    caps = rng.sample(CAPABILITIES, k)
    return CapabilityProfile({c: rng.randint(0, max_exp) for c in caps})


class AlgebraEligibility(unittest.TestCase):
    def setUp(self) -> None:
        self.rng = random.Random(20260117)

    def test_eligibility_equals_dominance_property(self) -> None:
        """H1 spot check: prime divisibility == componentwise dominance."""
        for _ in range(2000):
            req = rand_profile(self.rng)
            mod = rand_profile(self.rng)
            self.assertEqual(eligible(req, mod), componentwise_dominance(req, mod))

    def test_eligibility_examples(self) -> None:
        full = CapabilityProfile(
            {"mathematical_reasoning": 3, "planning": 2}
        )
        weak = CapabilityProfile({"mathematical_reasoning": 1})
        med = CapabilityProfile({"mathematical_reasoning": 2, "planning": 1})
        self.assertTrue(eligible(med, full))
        self.assertFalse(eligible(med, weak))
        self.assertTrue(componentwise_dominance(med, full))
        self.assertFalse(componentwise_dominance(med, weak))

    def test_unknown_never_satisfies_required(self) -> None:
        """Unknown capability is distinct from zero and never satisfies."""
        unknown = CapabilityProfile({})
        zero = CapabilityProfile({"planning": 0})
        req = CapabilityProfile({"planning": 1})
        self.assertFalse(eligible(req, unknown))
        self.assertFalse(eligible(req, zero))
        self.assertFalse(unknown.is_known("planning"))
        self.assertTrue(zero.is_known("planning"))
        self.assertEqual(unknown.exponent("planning"), 0)
        self.assertEqual(zero.exponent("planning"), 0)

    def test_arbitrary_precision_no_overflow(self) -> None:
        huge = CapabilityProfile({"mathematical_reasoning": 10**6})
        sig = signature(huge)
        self.assertEqual(sig, 2 ** (10**6))
        req = CapabilityProfile({"mathematical_reasoning": 10**6 - 1})
        self.assertTrue(eligible(req, huge))
        req2 = CapabilityProfile({"mathematical_reasoning": 10**6 + 1})
        self.assertFalse(eligible(req2, huge))


class AlgebraLatticeLaws(unittest.TestCase):
    def test_commutativity_associativity_idempotence_absorption(self) -> None:
        rng = random.Random(99)
        for _ in range(500):
            a = signature(rand_profile(rng))
            b = signature(rand_profile(rng))
            c = signature(rand_profile(rng))
            # commutativity
            self.assertEqual(gcd_signature(a, b), gcd_signature(b, a))
            self.assertEqual(lcm_signature(a, b), lcm_signature(b, a))
            # associativity
            self.assertEqual(
                gcd_signature(a, gcd_signature(b, c)),
                gcd_signature(gcd_signature(a, b), c),
            )
            self.assertEqual(
                lcm_signature(a, lcm_signature(b, c)),
                lcm_signature(lcm_signature(a, b), c),
            )
            # idempotence
            self.assertEqual(gcd_signature(a, a), a)
            self.assertEqual(lcm_signature(a, a), a)
            # absorption
            g = gcd_signature(a, b)
            l = lcm_signature(a, b)
            self.assertEqual(gcd_signature(g, l), g)
            self.assertEqual(lcm_signature(g, l), l)

    def test_gap_and_equivalence(self) -> None:
        full = CapabilityProfile({"mathematical_reasoning": 3, "planning": 2})
        weak = CapabilityProfile({"mathematical_reasoning": 1})
        med = CapabilityProfile({"mathematical_reasoning": 2, "planning": 1})
        self.assertEqual(capability_gap(med, weak), 22)  # factors 2 (math) * 11 (planning) missing
        self.assertEqual(capability_gap(med, full), 1)
        self.assertTrue(dominates(med, full))   # C(med) | C(full)
        self.assertFalse(dominates(full, med))  # C(full) ∤ C(med)
        self.assertTrue(equivalent(full, CapabilityProfile(dict(full.exponents))))
        self.assertFalse(equivalent(full, weak))


if __name__ == "__main__":
    unittest.main()
