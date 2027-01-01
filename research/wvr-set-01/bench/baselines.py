"""Phase D — Routing baselines B0-B9.

Every baseline shares the signature:
    select(task, models, evidence_by_model, criteria) -> str | None
except B9 (offline oracle), which additionally takes hidden_outcomes and is
used exclusively for retrospective measurement — the routing engine never
accesses hidden outcomes.

B4 (vector dominance) and B6 (prime-factor matching) must produce identical
eligibility results (H1). Any discrepancy is a correctness defect.
"""

from __future__ import annotations

import random
from typing import Callable

from algebraic_routing.algebra import CapabilityProfile, componentwise_dominance, eligible
from algebraic_routing.evidence import CapabilityEvidence, QualificationCriteria, map_to_level
from algebraic_routing.evidence import qualify_for
from algebraic_routing.router import ModelProfile, TaskRequirement, Router

Baseline = Callable[
    [TaskRequirement, list[ModelProfile], dict[str, CapabilityEvidence], QualificationCriteria],
    str | None,
]


# ---- B0: Random eligible model -----------------------------------------
def b0_random_eligible(
    task, models, evidence_by_model, criteria, rng: random.Random | None = None
) -> str | None:
    rng = rng or random.Random(0)
    candidates = _eligible_authorized_capacity(task, models, evidence_by_model, criteria)
    return rng.choice([m.model_identity for m in candidates]) if candidates else None


# ---- B1: Fixed general-purpose model -----------------------------------
def b1_fixed_general_purpose(
    task, models, evidence_by_model, criteria
) -> str | None:
    for m in models:
        if m.model_identity == "gp-1":
            if _feasible(m, task, models, evidence_by_model, criteria):
                return m.model_identity
            break
    return None


# ---- B2: Lowest-cost eligible model ------------------------------------
def b2_lowest_cost(
    task, models, evidence_by_model, criteria
) -> str | None:
    candidates = _eligible_authorized_capacity(task, models, evidence_by_model, criteria)
    if not candidates:
        return None
    return min(candidates, key=lambda m: m.cost_per_task).model_identity


# ---- B3: Highest empirically qualified success estimate -----------------
def b3_highest_success_estimate(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Naive: ranks on point estimate, not lower bound (small-sample inflated)."""
    best: str | None = None
    best_est = -1.0
    for m in _eligible_authorized_capacity(task, models, evidence_by_model, criteria):
        recs = evidence_by_model.get(m.model_identity, {})
        cap = next((c for c in task.requirements.exponents if c in recs), None)
        ev = recs[cap] if cap else None
        if ev and ev.num_trials >= criteria.min_trials:
            if ev.empirical_success_estimate > best_est:
                best_est = ev.empirical_success_estimate
                best = m.model_identity
    return best


# ---- B4: Conventional capability-vector dominance ----------------------
def b4_vector_dominance(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Componentwise dominance: c(m,i) >= r(t,i) for all i."""
    best: str | None = None
    best_cost = float("inf")
    for m in _feasible_models(task, models, evidence_by_model, criteria):
        if componentwise_dominance(task.requirements, m.capabilities):
            if m.cost_per_task < best_cost:
                best_cost = m.cost_per_task
                best = m.model_identity
    return best


# ---- B5: Boolean set / bitset matching ---------------------------------
def b5_bitset_matching(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Ignores capability levels; requires presence of each required cap."""
    req_bits = 0
    for i, c in enumerate(_CAP_LIST()):
        if task.requirements.exponent(c) >= 1:
            req_bits |= 1 << i
    best: str | None = None
    best_cost = float("inf")
    for m in _feasible_models(task, models, evidence_by_model, criteria):
        model_bits = 0
        for i, c in enumerate(_CAP_LIST()):
            if m.capabilities.exponent(c) >= 1:
                model_bits |= 1 << i
        if req_bits & ~model_bits:
            continue  # missing a required capability
        if m.cost_per_task < best_cost:
            best_cost = m.cost_per_task
            best = m.model_identity
    return best


_CAP_LIST_CACHE: list[str] | None = None


def _CAP_LIST() -> list[str]:
    global _CAP_LIST_CACHE
    if _CAP_LIST_CACHE is None:
        from algebraic_routing.algebra import CAPABILITIES

        _CAP_LIST_CACHE = list(CAPABILITIES)
    return _CAP_LIST_CACHE


# ---- B6: Natural-number prime-factor matching --------------------------
def b6_prime_factor_matching(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Prime divisibility: R(t) | C(m). Must agree with B4 (H1)."""
    best: str | None = None
    best_cost = float("inf")
    for m in _feasible_models(task, models, evidence_by_model, criteria):
        if eligible(task.requirements, m.capabilities):
            if m.cost_per_task < best_cost:
                best_cost = m.cost_per_task
                best = m.model_identity
    return best


# ---- B7: Algebraic matching with uncertainty-aware optimization --------
def b7_algebraic_router(
    task, models, evidence_by_model, criteria
) -> str | None:
    decision = Router(criteria).route(task, models, evidence_by_model)
    return decision.selected_model


# ---- B8: Capacity-constrained global assignment ------------------------
def b8_capacity_assignment(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Single-task batch assignment via the exhaustive oracle."""
    assignment = Router(criteria).assign_batch(
        [task], models, evidence_by_model, criteria, abstention_cost=10.0
    )
    return assignment.get(task.task_id)


# ---- B9: Offline oracle upper bound (retrospective only) ---------------
def b9_offline_oracle(
    task,
    models,
    evidence_by_model,
    criteria,
    hidden_outcomes: dict[tuple[str, str], bool] | None = None,
) -> str | None:
    """Uses hidden outcomes — retrospective measurement only. Not a router."""
    if hidden_outcomes is None:
        return None
    best: str | None = None
    best_p = -1.0
    for m in _feasible_models(task, models, evidence_by_model, criteria):
        p = 1.0 if hidden_outcomes.get((m.model_identity, task.task_id), False) else 0.0
        if p > best_p:
            best_p = p
            best = m.model_identity
    return best


BASELINES: dict[str, Baseline] = {
    "B0_random_eligible": b0_random_eligible,
    "B1_fixed_general_purpose": b1_fixed_general_purpose,
    "B2_lowest_cost_eligible": b2_lowest_cost,
    "B3_highest_success_estimate": b3_highest_success_estimate,
    "B4_vector_dominance": b4_vector_dominance,
    "B5_bitset_matching": b5_bitset_matching,
    "B6_prime_factor_matching": b6_prime_factor_matching,
    "B7_algebraic_router": b7_algebraic_router,
    "B8_capacity_assignment": b8_capacity_assignment,
}


def _qualified(
    m: ModelProfile,
    task: TaskRequirement,
    evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
    criteria: QualificationCriteria,
) -> bool:
    """Shared feasibility: algebraic eligibility + evidence qualification.

    Uses the same qualification function as the router so every comparator
    applies identical rules (all requirements, model/revision/provider/scope/
    freshness/sufficiency/level). Permutation-invariant over requirements.
    """
    qr = qualify_for(m, evidence_by_model, task.requirements, criteria, task)
    return qr.qualified


def _feasible(
    m: ModelProfile,
    task: TaskRequirement,
    models: list[ModelProfile],
    evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
    criteria: QualificationCriteria,
) -> bool:
    return (
        m.authorized
        and m.capacity > 0
        and eligible(task.requirements, m.capabilities)
        and _qualified(m, task, evidence_by_model, criteria)
    )


def _eligible_authorized_capacity(
    task: TaskRequirement,
    models: list[ModelProfile],
    evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
    criteria: QualificationCriteria,
) -> list[ModelProfile]:
    return [
        m for m in models if _feasible(m, task, models, evidence_by_model, criteria)
    ]


def _feasible_models(
    task: TaskRequirement,
    models: list[ModelProfile],
    evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
    criteria: QualificationCriteria,
) -> list[ModelProfile]:
    return [
        m
        for m in models
        if m.authorized
        and eligible(task.requirements, m.capabilities)
        and _qualified(m, task, evidence_by_model, criteria)
    ]


def b9_selector(
    hidden_outcomes: dict[tuple[str, str], bool]
) -> Baseline:
    """Factory: B9 bound to a hidden-outcomes table (retrospective only)."""

    def select(task, models, evidence_by_model, criteria):
        return b9_offline_oracle(
            task, models, evidence_by_model, criteria, hidden_outcomes
        )

    return select


def demo() -> None:
    from algebraic_routing.evidence import build_evidence
    from datasets.generator import generate_environment, QUAL_CRITERIA

    ds = generate_environment(seed=1, num_models=6, num_tasks=5)
    task = ds.tasks[0]
    evidence_by_model = {
        m.model_identity: ds.evidence.get(m.model_identity, {})
        for m in ds.models
    }
    for name, fn in list(BASELINES.items()) + [("B9_offline_oracle", b9_selector(ds.hidden_outcomes))]:
        pick = fn(task, ds.models, evidence_by_model, QUAL_CRITERIA)
        print(f"{name}: {pick}")


if __name__ == "__main__":
    demo()
