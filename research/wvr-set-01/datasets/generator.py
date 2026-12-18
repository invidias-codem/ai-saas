"""Phase E1 — Synthetic controlled environment dataset generator.

Deterministic, seeded dataset generator for the algebraic routing benchmark.
Produces models, tasks, capability evidence, and (separately, for the B9
offline oracle only) hidden execution outcomes. The routing engine and
baselines B0-B8 never see hidden outcomes.

Environments include:
  - specialized vs general-purpose models
  - identical models with noisy evaluation results
  - overlapping and incomparable capability profiles
  - missing competencies / incorrect or stale evidence
  - multi-capability tasks
  - out-of-distribution task families
  - resource-constrained assignments
  - conflicting cost and reliability objectives
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from algebraic_routing.algebra import CapabilityProfile
from algebraic_routing.evidence import (
    CapabilityEvidence,
    EvidenceValidityState,
    QualificationCriteria,
    build_evidence,
)
from algebraic_routing.pairing import VectorSchema, encode_vector
from algebraic_routing.router import ModelProfile, TaskRequirement

CAPABILITIES = [
    "mathematical_reasoning",
    "logical_inference",
    "memory_retrieval",
    "software_engineering",
    "planning",
    "visual_understanding",
    "evidence_verification",
    "uncertainty_calibration",
]

ONTOLOGY_VERSION = "1.0.0"

QUAL_CRITERIA = QualificationCriteria(
    ontology_version=ONTOLOGY_VERSION,
    min_trials=20,
    min_confidence=0.5,
    proficiency_lower=0.7,
    expert_lower=0.9,
    max_age_days=None,
)

VECTOR_SCHEMA = VectorSchema(dimension=len(CAPABILITIES), version="1.0.0")


@dataclass
class SyntheticDataset:
    models: list[ModelProfile]
    tasks: list[TaskRequirement]
    evidence: dict[str, dict[str, CapabilityEvidence]]  # model_id -> capability -> evidence
    hidden_outcomes: dict[tuple[str, str], bool]  # (model_id, task_id) -> success
    seed: int
    description: str


def _wilson(successes: int, trials: int, z: float = 1.96) -> tuple[float, float]:
    """Wilson score interval (stdlib only). Conservative on small samples."""
    if trials <= 0:
        return 0.0, 0.0
    phat = successes / trials
    denom = 1.0 + z * z / trials
    center = (phat + z * z / (2 * trials)) / denom
    half = (z / denom) * (
        phat * (1 - phat) / trials + z * z / (4 * trials * trials)
    ) ** 0.5
    return max(0.0, center - half), min(1.0, center + half)


def _make_evidence(
    rng: random.Random,
    model_id: str,
    capability_id: str,
    true_quality: float,
    trials: int = 50,
    stale: bool = False,
) -> CapabilityEvidence:
    successes = sum(1 for _ in range(trials) if rng.random() < true_quality)
    estimate = successes / trials
    lower, upper = _wilson(successes, trials)
    validity = EvidenceValidityState.STALE if stale else EvidenceValidityState.VERIFIED
    return CapabilityEvidence(
        model_identity=model_id,
        model_revision="r1",
        provider="synthetic",
        runtime_configuration="synthetic",
        capability_id=capability_id,
        task_family="synthetic",
        difficulty_level="medium",
        num_trials=trials,
        num_successes=successes,
        empirical_success_estimate=estimate,
        uncertainty_lower=lower,
        uncertainty_upper=upper,
        evidence_provenance=f"synthetic",
        timestamp="2026-01-01T00:00:00Z",
        evaluation_methodology="deterministic-simulation",
        applicable_context="synthetic",
        limitations="noise-injected",
        validity_state=validity,
        ontology_version=ONTOLOGY_VERSION,
    )


def generate_environment(
    *,
    seed: int = 0,
    num_models: int = 8,
    num_tasks: int = 20,
    noise: float = 0.15,
    stale_evidence: bool = False,
    description: str = "baseline environment",
) -> SyntheticDataset:
    rng = random.Random(seed)

    # --- Models ---------------------------------------------------------
    models: list[ModelProfile] = []
    # General-purpose model: moderate across all capabilities, higher cost.
    models.append(
        ModelProfile(
            model_identity="gp-1",
            model_revision="r1",
            provider="synthetic",
            capabilities=CapabilityProfile({c: 2 for c in CAPABILITIES}),
            cost_per_task=1.0,
            latency_per_task=200.0,
            capacity=100,
            authorized=True,
        )
    )
    # Specialized models: strong in one/two capabilities, cheap and fast.
    for i in range(num_models - 1):
        cap = CAPABILITIES[i % len(CAPABILITIES)]
        exps = {c: 0 for c in CAPABILITIES}
        exps[cap] = 3
        cap2 = CAPABILITIES[(i + 1) % len(CAPABILITIES)]
        exps[cap2] = 1
        models.append(
            ModelProfile(
                model_identity=f"spec-{i}-{cap}",
                model_revision="r1",
                provider="synthetic",
                capabilities=CapabilityProfile(exps),
                cost_per_task=rng.uniform(0.1, 0.4),
                latency_per_task=rng.uniform(20.0, 80.0),
                capacity=rng.randint(1, 5),
                authorized=rng.random() > 0.1,  # ~10% unauthorized
            )
        )

    # --- Tasks ----------------------------------------------------------
    tasks: list[TaskRequirement] = []
    for i in range(num_tasks):
        family = rng.choice(["arithmetic", "coding", "reasoning", "vision", "planning"])
        difficulty = rng.choice(["easy", "medium", "hard"])
        req_caps = rng.sample(CAPABILITIES, rng.randint(1, 3))
        exps = {c: rng.randint(1, 2) for c in req_caps}
        requirements = CapabilityProfile(exps)
        vector = [requirements.exponent(c) for c in CAPABILITIES]
        code = encode_vector(vector, VECTOR_SCHEMA)
        tasks.append(
            TaskRequirement(
                task_id=f"task-{i}",
                task_family=family,
                difficulty=difficulty,
                requirements=requirements,
                canonical_signature=code,
            )
        )

    # --- Evidence -------------------------------------------------------
    evidence: dict[str, dict[str, CapabilityEvidence]] = {}
    hidden_outcomes: dict[tuple[str, str], bool] = {}
    for m in models:
        evidence[m.model_identity] = {}
        for c in CAPABILITIES:
            base = 0.9 if m.capabilities.exponent(c) >= 3 else (
                0.6 if m.capabilities.exponent(c) >= 1 else 0.4
            )
            if m.model_identity == "gp-1":
                base = 0.7
            true_quality = min(1.0, max(0.0, base + rng.uniform(-noise, noise)))
            evidence[m.model_identity][c] = _make_evidence(
                rng, m.model_identity, c, true_quality, stale=stale_evidence
            )

    # --- Hidden outcomes (B9 offline oracle ONLY) -----------------------
    for m in models:
        for t in tasks:
            coverage = all(
                m.capabilities.exponent(c) >= t.requirements.exponent(c)
                for c in t.requirements.exponents
            )
            hidden_outcomes[(m.model_identity, t.task_id)] = rng.random() < (
                0.85 if coverage else 0.3
            )

    return SyntheticDataset(
        models=models,
        tasks=tasks,
        evidence=evidence,
        hidden_outcomes=hidden_outcomes,
        seed=seed,
        description=description,
    )
