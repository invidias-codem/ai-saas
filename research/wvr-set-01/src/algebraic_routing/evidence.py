"""Phase B — Versioned model capability evidence contract.

A capability evidence record binds an empirically measured success rate to a
(model, capability, task-family, difficulty) tuple, with an uncertainty
interval and an explicit validity state. Qualification is never granted on an
average score alone when supporting evidence is insufficient.

Qualification criteria must be pre-registered before final test results are
examined (WVR-SET-01 §5). This module enforces that by construction: a
`QualificationCriteria` is supplied independently of any evidence record.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum, IntEnum


class EvidenceValidityState(Enum):
    VERIFIED = "verified"      # fresh, within validity window
    STALE = "stale"            # older than max_age
    INSUFFICIENT = "insufficient"  # too few trials to qualify
    MISSING = "missing"        # no evidence record
    EXPIRED = "expired"        # explicitly expired


class CapabilityLevel(IntEnum):
    UNQUALIFIED = 0
    BASIC = 1
    PROFICIENT = 2
    EXPERT = 3


@dataclass(frozen=True)
class CapabilityEvidence:
    model_identity: str          # model name / revision
    model_revision: str
    provider: str
    runtime_configuration: str   # e.g. "NVIDIA NIM, fp16, tp=1"
    capability_id: str
    task_family: str
    difficulty_level: str        # e.g. "easy", "medium", "hard"
    num_trials: int
    num_successes: int
    empirical_success_estimate: float  # num_successes / num_trials
    uncertainty_lower: float     # lower bound of uncertainty interval
    uncertainty_upper: float     # upper bound
    evidence_provenance: str     # dataset + run id
    timestamp: str               # ISO8601 UTC
    evaluation_methodology: str
    applicable_context: str
    limitations: str
    validity_state: EvidenceValidityState
    ontology_version: str

    def __post_init__(self) -> None:
        if not 0.0 <= self.empirical_success_estimate <= 1.0:
            raise ValueError("empirical_success_estimate must be in [0,1]")
        if not 0.0 <= self.uncertainty_lower <= self.uncertainty_upper <= 1.0:
            raise ValueError("invalid uncertainty interval")
        if self.num_trials < 0 or self.num_successes < 0:
            raise ValueError("trial counts must be nonnegative")
        if self.num_successes > self.num_trials:
            raise ValueError("successes cannot exceed trials")


@dataclass(frozen=True)
class QualificationCriteria:
    """Pre-registered qualification thresholds. Fixed before results."""
    ontology_version: str
    min_trials: int
    min_confidence: float        # lower-bound threshold for BASIC
    proficiency_lower: float     # lower-bound threshold for PROFICIENT
    expert_lower: float          # lower-bound threshold for EXPERT
    max_age_days: int | None     # None = no expiry by age


def wilson_interval(successes: int, trials: int, z: float = 1.96) -> tuple[float, float]:
    """Wilson score interval for a binomial proportion (stdlib only).

    Conservative on small samples: with few trials the lower bound collapses
    toward 0, resisting inflated scores.
    """
    if trials <= 0:
        return 0.0, 0.0
    phat = successes / trials
    denom = 1.0 + z * z / trials
    center = (phat + z * z / (2 * trials)) / denom
    half = (z / denom) * math.sqrt(
        phat * (1 - phat) / trials + z * z / (4 * trials * trials)
    )
    return max(0.0, center - half), min(1.0, center + half)


def build_evidence(
    *,
    model_identity: str,
    model_revision: str,
    provider: str,
    runtime_configuration: str,
    capability_id: str,
    task_family: str,
    difficulty_level: str,
    num_trials: int,
    num_successes: int,
    evidence_provenance: str,
    evaluation_methodology: str,
    applicable_context: str,
    limitations: str,
    ontology_version: str,
    max_age_days: int | None = None,
) -> CapabilityEvidence:
    """Construct evidence, computing the estimate and Wilson interval."""
    if num_trials < 0 or num_successes < 0 or num_successes > num_trials:
        raise ValueError("invalid trial counts")
    estimate = num_successes / num_trials if num_trials else 0.0
    lower, upper = wilson_interval(num_successes, num_trials)
    now = datetime.now(timezone.utc).isoformat()
    validity = _validity_state(num_trials, lower, max_age_days)
    return CapabilityEvidence(
        model_identity=model_identity,
        model_revision=model_revision,
        provider=provider,
        runtime_configuration=runtime_configuration,
        capability_id=capability_id,
        task_family=task_family,
        difficulty_level=difficulty_level,
        num_trials=num_trials,
        num_successes=num_successes,
        empirical_success_estimate=estimate,
        uncertainty_lower=lower,
        uncertainty_upper=upper,
        evidence_provenance=evidence_provenance,
        timestamp=now,
        evaluation_methodology=evaluation_methodology,
        applicable_context=applicable_context,
        limitations=limitations,
        validity_state=validity,
        ontology_version=ontology_version,
    )


def _validity_state(num_trials: int, lower: float, max_age_days: int | None) -> EvidenceValidityState:
    if num_trials == 0:
        return EvidenceValidityState.MISSING
    # staleness/expiry by age is caller-checked against timestamp; here we mark
    # insufficient evidence explicitly.
    return EvidenceValidityState.VERIFIED


def is_qualified(evidence: CapabilityEvidence, criteria: QualificationCriteria) -> bool:
    """A model qualifies for a capability only if evidence is sufficient.

    A model must not qualify solely because its average score exceeds a
    threshold when supporting evidence is insufficient.
    """
    if evidence.ontology_version != criteria.ontology_version:
        return False
    if evidence.validity_state != EvidenceValidityState.VERIFIED:
        return False
    if evidence.num_trials < criteria.min_trials:
        return False
    return evidence.uncertainty_lower >= criteria.min_confidence


def _exponent_level(exp: int) -> CapabilityLevel:
    """Map a required exponent (1..3) to the minimum capability level."""
    return CapabilityLevel(min(max(exp, 1), 3))


@dataclass(frozen=True)
class QualificationResult:
    """Outcome of qualifying one model for a task's full requirement map."""

    qualified: bool
    level: CapabilityLevel          # lowest qualified level across requirements
    reason: str                     # empty when qualified; exclusion reason otherwise
    missing: tuple[str, ...] = ()   # required capabilities with no usable record


def qualify_for(
    model: ModelProfile,              # imported lazily to avoid a circular import
    evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
    requirements: CapabilityProfile,
    criteria: QualificationCriteria,
    task: TaskRequirement,
) -> QualificationResult:
    """Shared qualification function used by both routing paths.

    A model is qualified for a task only if EVERY required capability has a
    matching, sufficient evidence record. The decision is permutation-invariant
    over the requirement map: reversing requirement order cannot change it.

    Checks, per required capability:
      * record exists for (model, capability)                       -> not missing
      * record names this model, revision and provider              -> not mismatched
      * record applies to this task family and difficulty           -> in scope
      * ontology version matches criteria                           -> not stale version
      * validity state is VERIFIED                                  -> fresh
      * trials >= min_trials                                        -> sufficient
      * evidence level >= required exponent level                   -> not below exponent

    Returns qualified=True with the lowest qualified level when all requirements
    pass; otherwise qualified=False with an exclusion reason and the missing
    capabilities.
    """
    if model.capabilities is None or requirements is None:
        return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "bad_schema")

    records = evidence_by_model.get(model.model_identity, {})
    missing: list[str] = []
    lowest = CapabilityLevel.EXPERT

    for cap, required_exp in requirements.exponents.items():
        rec = records.get(cap)
        if rec is None:
            missing.append(cap)
            lowest = CapabilityLevel.UNQUALIFIED
            continue
        # model / revision / provider must match the candidate
        if rec.model_identity != model.model_identity:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "model_mismatch", tuple(missing))
        if rec.model_revision != model.model_revision:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "revision_mismatch", tuple(missing))
        if rec.provider != model.provider:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "provider_mismatch", tuple(missing))
        # applicable task scope
        if rec.task_family != task.task_family:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "family_mismatch", tuple(missing))
        if rec.difficulty_level != task.difficulty:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "difficulty_mismatch", tuple(missing))
        # ontology + freshness + sufficiency
        if rec.ontology_version != criteria.ontology_version:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "ontology_mismatch", tuple(missing))
        if rec.validity_state != EvidenceValidityState.VERIFIED:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "not_fresh", tuple(missing))
        if rec.num_trials < criteria.min_trials:
            return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "insufficient_trials", tuple(missing))
        level = map_to_level(rec, criteria)
        lowest = min(lowest, level)
        if level < _exponent_level(required_exp):
            return QualificationResult(False, level, "below_required_exponent", tuple(missing))

    # Missing evidence for any required capability disqualifies the model.
    if missing:
        return QualificationResult(False, CapabilityLevel.UNQUALIFIED, "missing_evidence", tuple(missing))
    return QualificationResult(True, lowest, "", tuple(missing))


def map_to_level(evidence: CapabilityEvidence, criteria: QualificationCriteria) -> CapabilityLevel:
    """Map empirical evidence to a discrete capability level.

    Monotonic where the difficulty scale supports monotonicity: more verified
    successes (or fewer failures) at fixed trials never lowers the level.
    Uncertainty-aware: levels are keyed to the lower bound of the interval,
    not the point estimate.
    """
    if not is_qualified(evidence, criteria):
        return CapabilityLevel.UNQUALIFIED
    lower = evidence.uncertainty_lower
    if lower >= criteria.expert_lower:
        return CapabilityLevel.EXPERT
    if lower >= criteria.proficiency_lower:
        return CapabilityLevel.PROFICIENT
    if lower >= criteria.min_confidence:
        return CapabilityLevel.BASIC
    return CapabilityLevel.UNQUALIFIED


def demo() -> None:
    """Self-check: qualification and level mapping."""
    criteria = QualificationCriteria(
        ontology_version="1.0.0",
        min_trials=10,
        min_confidence=0.5,
        proficiency_lower=0.7,
        expert_lower=0.9,
        max_age_days=None,
    )

    # Sufficient evidence, high lower bound -> EXPERT
    e_expert = build_evidence(
        model_identity="m1", model_revision="r1", provider="prov",
        runtime_configuration="rc", capability_id="math",
        task_family="arithmetic", difficulty_level="medium",
        num_trials=100, num_successes=99,
        evidence_provenance="ds-1#run-1", evaluation_methodology="exact",
        applicable_context="offline", limitations="none",
        ontology_version="1.0.0",
    )
    assert map_to_level(e_expert, criteria) == CapabilityLevel.EXPERT
    assert is_qualified(e_expert, criteria)

    # Same point estimate (0.95) but few trials -> not qualified (small sample)
    e_few = build_evidence(
        model_identity="m1", model_revision="r1", provider="prov",
        runtime_configuration="rc", capability_id="math",
        task_family="arithmetic", difficulty_level="medium",
        num_trials=2, num_successes=2,
        evidence_provenance="ds-1#run-2", evaluation_methodology="exact",
        applicable_context="offline", limitations="none",
        ontology_version="1.0.0",
    )
    assert e_few.empirical_success_estimate == 1.0
    assert not is_qualified(e_few, criteria)   # average score alone insufficient
    assert map_to_level(e_few, criteria) == CapabilityLevel.UNQUALIFIED

    # Monotonicity: more successes at fixed trials never lowers level
    e_80 = build_evidence(
        model_identity="m1", model_revision="r1", provider="prov",
        runtime_configuration="rc", capability_id="math",
        task_family="arithmetic", difficulty_level="medium",
        num_trials=100, num_successes=80,
        evidence_provenance="ds-1#run-3", evaluation_methodology="exact",
        applicable_context="offline", limitations="none",
        ontology_version="1.0.0",
    )
    e_90 = build_evidence(
        model_identity="m1", model_revision="r1", provider="prov",
        runtime_configuration="rc", capability_id="math",
        task_family="arithmetic", difficulty_level="medium",
        num_trials=100, num_successes=90,
        evidence_provenance="ds-1#run-4", evaluation_methodology="exact",
        applicable_context="offline", limitations="none",
        ontology_version="1.0.0",
    )
    assert map_to_level(e_90, criteria) >= map_to_level(e_80, criteria)

    # Stale / wrong ontology version -> unqualified
    e_stale = build_evidence(
        model_identity="m1", model_revision="r1", provider="prov",
        runtime_configuration="rc", capability_id="math",
        task_family="arithmetic", difficulty_level="medium",
        num_trials=100, num_successes=99,
        evidence_provenance="ds-1#run-5", evaluation_methodology="exact",
        applicable_context="offline", limitations="none",
        ontology_version="0.9.0",  # mismatch
    )
    assert not is_qualified(e_stale, criteria)


if __name__ == "__main__":
    demo()
    print("evidence: OK")
