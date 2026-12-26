"""Phase G — Adversarial qualification (key cases).

Covers: integer overflow / oversized exponents, malformed profiles, unknown
capabilities, incompatible ontology versions, forged/missing evidence, zero
requirements, empty candidate sets, exhausted capacity, stale evidence.
Invariant: no algebraic match grants execution authority; eligibility is
necessary but not sufficient for authorization.
"""

from __future__ import annotations

import unittest

from algebraic_routing.algebra import (
    CapabilityProfile,
    capability_gap,
    eligible,
    signature,
)
from algebraic_routing.evidence import (
    CapabilityEvidence,
    CapabilityLevel,
    EvidenceValidityState,
    QualificationCriteria,
    build_evidence,
    is_qualified,
    map_to_level,
)
from algebraic_routing.router import (
    ModelProfile,
    Router,
    RoutingStatus,
    TaskRequirement,
)

CAPS = ["mathematical_reasoning", "logical_inference", "memory_retrieval"]


def profile(exps: dict[str, int]) -> CapabilityProfile:
    return CapabilityProfile(exps)


class AdversarialAlgebra(unittest.TestCase):
    def test_oversized_exponents_no_overflow(self) -> None:
        """Arbitrary precision: 2^(10^7) computed exactly, no truncation."""
        huge = profile({"mathematical_reasoning": 10**7})
        sig = signature(huge)
        self.assertEqual(sig, 2 ** (10**7))
        req = profile({"mathematical_reasoning": 10**7 - 1})
        self.assertTrue(eligible(req, huge))
        too_big = profile({"mathematical_reasoning": 10**7 + 1})
        self.assertFalse(eligible(too_big, huge))

    def test_unknown_capability_rejected(self) -> None:
        """Unknown prime assignment is not a valid capability."""
        with self.assertRaises(KeyError):
            CapabilityProfile({"not_a_capability": 1})

    def test_invalid_integer_values_rejected(self) -> None:
        with self.assertRaises(ValueError):
            CapabilityProfile({"mathematical_reasoning": -1})
        with self.assertRaises(ValueError):
            CapabilityProfile({"mathematical_reasoning": 1.5})
        with self.assertRaises(ValueError):
            CapabilityProfile({"mathematical_reasoning": True})

    def test_zero_requirements(self) -> None:
        """Zero requirements: empty profile requires nothing (eligibility = True)."""
        empty = profile({})
        m = profile({"mathematical_reasoning": 5})
        self.assertTrue(eligible(empty, m))

    def test_missing_capability_never_satisfies_positive_requirement(self) -> None:
        req = profile({"planning": 1})
        unknown = profile({})  # planning not recorded -> unknown, not zero
        self.assertFalse(eligible(req, unknown))


class AdversarialEvidence(unittest.TestCase):
    def test_stale_evidence_unqualified(self) -> None:
        from algebraic_routing.evidence import EvidenceValidityState

        ev = build_evidence(
            model_identity="m1", model_revision="r1", provider="p",
            runtime_configuration="rc", capability_id="math",
            task_family="arith", difficulty_level="medium",
            num_trials=100, num_successes=99,
            evidence_provenance="ds#run", evaluation_methodology="exact",
            applicable_context="synthetic", limitations="none",
            ontology_version="1.0.0",
        )
        # Force stale.
        ev = CapabilityEvidence(
            **{**ev.__dict__, "validity_state": EvidenceValidityState.STALE}
        )
        criteria = QualificationCriteria(
            ontology_version="1.0.0", min_trials=10, min_confidence=0.5,
            proficiency_lower=0.7, expert_lower=0.9, max_age_days=None,
        )
        self.assertFalse(is_qualified(ev, criteria))
        self.assertEqual(map_to_level(ev, criteria), CapabilityLevel.UNQUALIFIED)

    def test_insufficient_trials_unqualified_despite_perfect_score(self) -> None:
        criteria = QualificationCriteria(
            ontology_version="1.0.0", min_trials=20, min_confidence=0.5,
            proficiency_lower=0.7, expert_lower=0.9, max_age_days=None,
        )
        ev = build_evidence(
            model_identity="m1", model_revision="r1", provider="p",
            runtime_configuration="rc", capability_id="math",
            task_family="arith", difficulty_level="medium",
            num_trials=2, num_successes=2,
            evidence_provenance="ds#run", evaluation_methodology="exact",
            applicable_context="synthetic", limitations="none",
            ontology_version="1.0.0",
        )
        self.assertEqual(ev.empirical_success_estimate, 1.0)
        self.assertFalse(is_qualified(ev, criteria))

    def test_incompatible_ontology_version_unqualified(self) -> None:
        criteria = QualificationCriteria(
            ontology_version="1.0.0", min_trials=10, min_confidence=0.5,
            proficiency_lower=0.7, expert_lower=0.9, max_age_days=None,
        )
        ev = build_evidence(
            model_identity="m1", model_revision="r1", provider="p",
            runtime_configuration="rc", capability_id="math",
            task_family="arith", difficulty_level="medium",
            num_trials=100, num_successes=99,
            evidence_provenance="ds#run", evaluation_methodology="exact",
            applicable_context="synthetic", limitations="none",
            ontology_version="0.9.0",
        )
        self.assertFalse(is_qualified(ev, criteria))


class AdversarialRouter(unittest.TestCase):
    def setUp(self) -> None:
        self.criteria = QualificationCriteria(
            ontology_version="1.0.0", min_trials=10, min_confidence=0.5,
            proficiency_lower=0.7, expert_lower=0.9, max_age_days=None,
        )
        self.req = CapabilityProfile({"mathematical_reasoning": 2})
        self.task = TaskRequirement("t1", "arith", "medium", self.req,
                                    signature(self.req))

    def test_empty_candidate_set_abstains(self) -> None:
        decision = Router(self.criteria).route(self.task, [], {})
        self.assertEqual(decision.status, RoutingStatus.ABSTAINED)
        self.assertIsNone(decision.selected_model)

    def test_exhausted_capacity_abstains(self) -> None:
        m = ModelProfile("m1", "r1", "p", profile({"mathematical_reasoning": 3}),
                         cost_per_task=1.0, latency_per_task=10.0, capacity=0,
                         authorized=True)
        from algebraic_routing.evidence import build_evidence
        ev = build_evidence(
            model_identity="m1", model_revision="r1", provider="p",
            runtime_configuration="rc", capability_id="mathematical_reasoning",
            task_family="arith", difficulty_level="medium",
            num_trials=50, num_successes=45,
            evidence_provenance="ds#run", evaluation_methodology="exact",
            applicable_context="synthetic", limitations="none",
            ontology_version="1.0.0",
        )
        decision = Router(self.criteria).route(self.task, [m], {"m1": {"mathematical_reasoning": ev}},
                                               capacity_used={"m1": 0})
        # capacity 0 -> exhausted -> abstain
        self.assertEqual(decision.status, RoutingStatus.ABSTAINED)
        self.assertIsNone(decision.selected_model)

    def test_unauthorized_model_not_selected(self) -> None:
        m_auth = ModelProfile("ma", "r1", "p", profile({"mathematical_reasoning": 3}),
                              cost_per_task=1.0, latency_per_task=10.0, capacity=5,
                              authorized=True)
        m_unauth = ModelProfile("mu", "r1", "p", profile({"mathematical_reasoning": 3}),
                                cost_per_task=0.1, latency_per_task=1.0, capacity=5,
                                authorized=False)
        from algebraic_routing.evidence import build_evidence
        ev_auth = build_evidence(
            model_identity="ma", model_revision="r1", provider="p",
            runtime_configuration="rc", capability_id="mathematical_reasoning",
            task_family="arith", difficulty_level="medium",
            num_trials=50, num_successes=45,
            evidence_provenance="ds#run", evaluation_methodology="exact",
            applicable_context="synthetic", limitations="none",
            ontology_version="1.0.0",
        )
        ev_unauth = build_evidence(
            model_identity="mu", model_revision="r1", provider="p",
            runtime_configuration="rc", capability_id="mathematical_reasoning",
            task_family="arith", difficulty_level="medium",
            num_trials=50, num_successes=49,
            evidence_provenance="ds#run", evaluation_methodology="exact",
            applicable_context="synthetic", limitations="none",
            ontology_version="1.0.0",
        )
        decision = Router(self.criteria).route(
            self.task, [m_auth, m_unauth],
            {"ma": {"mathematical_reasoning": ev_auth},
             "mu": {"mathematical_reasoning": ev_unauth}}
        )
        # Unauthorized cheaper model must NOT be selected (eligibility != authorization).
        self.assertNotEqual(decision.selected_model, "mu")
        self.assertEqual(decision.selected_model, "ma")


if __name__ == "__main__":
    unittest.main()
