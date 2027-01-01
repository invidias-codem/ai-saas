"""Phase C — Deterministic routing interface.

Six mandated stages:
  1. Validate task and model schemas
  2. Resolve qualified capability evidence
  3. Determine algebraic eligibility (prime divisibility == dominance)
  4. Independently enforce authorization
  5. Optimize within the eligible model set
  6. Produce an auditable routing decision

Abstains or escalates when evidence is insufficient; fails closed when
critical information is unavailable. No execution authority is granted by
algebraic match — eligibility is necessary, not sufficient, for authorization.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from itertools import product
from typing import Iterable

from algebraic_routing.algebra import (
    CapabilityProfile,
    capability_gap,
    eligible,
    signature,
)
from algebraic_routing.evidence import (  # noqa: E402
    CapabilityEvidence,
    CapabilityLevel,
    QualificationCriteria,
    QualificationResult,
    map_to_level,
    qualify_for,
)


class RoutingStatus(Enum):
    SELECTED = "selected"
    ABSTAINED = "abstained"
    ESCALATED = "escalated"
    FAIL_CLOSED = "fail_closed"


@dataclass(frozen=True)
class TaskRequirement:
    task_id: str
    task_family: str
    difficulty: str
    requirements: CapabilityProfile          # R(t)
    canonical_signature: int                 # f(t): requirement-vector code


@dataclass(frozen=True)
class ModelProfile:
    model_identity: str
    model_revision: str
    provider: str
    capabilities: CapabilityProfile          # C(m)
    cost_per_task: float
    latency_per_task: float
    capacity: int                            # max concurrent tasks
    authorized: bool                         # independent authorization gate


@dataclass(frozen=True)
class RoutingDecision:
    task_id: str
    status: RoutingStatus
    eligible_models: tuple[str, ...]
    rejected_models: tuple[str, ...]
    capability_gaps: dict[str, int]          # task -> gap signature
    selected_model: str | None
    selection_justification: str
    evidence_references: tuple[str, ...]
    uncertainty: float
    estimated_cost: float
    estimated_latency: float
    stage_reasons: tuple[str, ...] = field(default_factory=tuple)


class Router:
    """Deterministic algebraic router (research reference, isolated)."""

    def __init__(
        self,
        criteria: QualificationCriteria,
        alpha: float = 1.0,
        beta: float = 1.0,
        gamma: float = 1.0,
    ) -> None:
        self.criteria = criteria
        self.alpha = alpha
        self.beta = beta
        self.gamma = gamma

    # ---- Stage 1: validate schemas -------------------------------------
    def validate(self, task: TaskRequirement, models: Iterable[ModelProfile]) -> tuple[bool, str]:
        reasons: list[str] = []
        if not task.task_id or not task.task_family:
            return False, "task schema invalid: missing task_id or task_family"
        if task.requirements is None:
            return False, "task schema invalid: missing requirements"
        for m in models:
            if not m.model_identity or not m.provider:
                return False, f"model schema invalid: {m.model_identity}"
            if m.capacity < 0:
                return False, f"model schema invalid: negative capacity for {m.model_identity}"
            reasons.append(f"model {m.model_identity} schema valid")
        reasons.append(f"task {task.task_id} schema valid")
        return True, "; ".join(reasons)

    # ---- Stage 2: resolve qualified capability evidence ----------------
    def resolve_evidence(
        self, task: TaskRequirement, evidence_by_model: dict[str, CapabilityEvidence]
    ) -> dict[str, CapabilityEvidence]:
        """Keep only evidence for the task's capabilities that qualifies."""
        qualified: dict[str, CapabilityEvidence] = {}
        for model_id, evidence in evidence_by_model.items():
            if evidence.capability_id not in task.requirements.exponents:
                continue
            if map_to_level(evidence, self.criteria) == CapabilityLevel.UNQUALIFIED:
                continue
            qualified[model_id] = evidence
        return qualified

    # ---- Stage 3: algebraic eligibility --------------------------------
    def eligible_set(
        self, task: TaskRequirement, models: list[ModelProfile]
    ) -> tuple[list[ModelProfile], list[ModelProfile], dict[str, int]]:
        eligible_models: list[ModelProfile] = []
        rejected: list[ModelProfile] = []
        gaps: dict[str, int] = {}
        for m in models:
            if eligible(task.requirements, m.capabilities):
                eligible_models.append(m)
                gaps[m.model_identity] = 1  # covered: gap trivially 1
            else:
                rejected.append(m)
                gaps[m.model_identity] = capability_gap(task.requirements, m.capabilities)
        return eligible_models, rejected, gaps

    # ---- Stage 4: authorization (independent gate) ---------------------
    def authorize(
        self, models: list[ModelProfile]
    ) -> tuple[list[ModelProfile], list[ModelProfile]]:
        authorized = [m for m in models if m.authorized]
        unauthorized = [m for m in models if not m.authorized]
        return authorized, unauthorized

    # ---- Stage 5: optimize within eligible set -------------------------
    def optimize(
        self,
        task: TaskRequirement,
        candidates: list[ModelProfile],
        failure_probability: dict[str, float] | None = None,
    ) -> ModelProfile | None:
        """Minimize alpha*cost + beta*latency + gamma*failure_probability.

        Exhaustive over the candidate set (small instances in research).
        """
        failure_probability = failure_probability or {}
        if not candidates:
            return None

        best: ModelProfile | None = None
        best_score = None
        for m in candidates:
            failure_prob = failure_probability.get(m.model_identity, 1.0)
            score = (
                self.alpha * m.cost_per_task
                + self.beta * m.latency_per_task
                + self.gamma * failure_prob
            )
            if best_score is None or score < best_score:
                best_score = score
                best = m
        return best

    # ---- Stage 6: auditable routing decision ---------------------------
    def route(
        self,
        task: TaskRequirement,
        models: list[ModelProfile],
        evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
        capacity_used: dict[str, int] | None = None,
    ) -> RoutingDecision:
        capacity_used = capacity_used or {}
        stage_reasons: list[str] = []

        # Stage 1
        ok, reason = self.validate(task, models)
        stage_reasons.append(f"validate: {reason}")
        if not ok:
            return self._fail(task, [], [], stage_reasons, RoutingStatus.FAIL_CLOSED)
        # Stage 2+3 — shared qualification over the full requirement map.
        # qualify_for checks every required capability (model, revision, provider,
        # task scope, ontology, freshness, sufficiency, evidence level). The
        # decision is permutation-invariant: requirement order cannot change it.
        qualification: dict[str, QualificationResult] = {
            m.model_identity: qualify_for(
                m, evidence_by_model, task.requirements, self.criteria, task
            )
            for m in models
        }
        qualified_models = [m for m in models if qualification[m.model_identity].qualified]
        rejected_models = [m for m in models if not qualification[m.model_identity].qualified]
        exclusion_reasons = {
            mid: qr.reason for mid, qr in qualification.items() if not qr.qualified
        }
        stage_reasons.append(
            f"qualification: {len(qualified_models)} qualified, "
            f"{len(rejected_models)} rejected"
        )

        # Stage 4 — independent authorization (qualified models only)
        authorized = [m for m in qualified_models if m.authorized]
        unauthorized = [m for m in qualified_models if not m.authorized]
        rejected_identities = [m.model_identity for m in rejected_models] + [
            m.model_identity for m in unauthorized
        ]
        stage_reasons.append(
            f"authorization: *** authorized, {len(unauthorized)} unauthorized"
        )

        # Capacity constraints
        capacity_ok = [
            m
            for m in authorized
            if capacity_used.get(m.model_identity, 0) < m.capacity
        ]
        stage_reasons.append(f"capacity: {len(capacity_ok)} with remaining capacity")

        if not capacity_ok:
            return self._fail(
                task,
                rejected_models,
                rejected_identities,
                stage_reasons,
                RoutingStatus.ABSTAINED,
                exclusion_reasons,
            )

        # Stage 5 — optimize
        failure_probability = {}
        for m in capacity_ok:
            recs = evidence_by_model.get(m.model_identity, {})
            cap = next((c for c in task.requirements.exponents if c in recs), None)
            ev = recs[cap] if cap else None
            failure_probability[m.model_identity] = 1.0 - (
                ev.uncertainty_lower if ev else 1.0
            )
        selected = self.optimize(task, capacity_ok, failure_probability)
        stage_reasons.append(
            f"optimization: selected {selected.model_identity if selected else 'none'}"
        )

        if selected is None:
            return self._fail(
                task,
                rejected_models,
                rejected_identities,
                stage_reasons,
                RoutingStatus.ABSTAINED,
                exclusion_reasons,
            )

        cap = next(iter(task.requirements.exponents)) if task.requirements.exponents else None
        recs = evidence_by_model.get(selected.model_identity, {})
        sel_ev = recs[cap] if cap and cap in recs else None
        sel_qr = qualification[selected.model_identity]
        return RoutingDecision(
            task_id=task.task_id,
            status=RoutingStatus.SELECTED,
            eligible_models=tuple(m.model_identity for m in qualified_models),
            rejected_models=tuple(rejected_identities),
            capability_gaps={
                m.model_identity: capability_gap(task.requirements, m.capabilities)
                for m in rejected_models
            },
            selected_model=selected.model_identity,
            selection_justification=(
                f"minimizes {self.alpha}*cost + {self.beta}*latency + "
                f"{self.gamma}*failure among qualified, authorized, capacity-available "
                f"models (evidence level {sel_qr.level.name})"
            ),
            evidence_references=(
                (sel_ev.evidence_provenance,) if sel_ev else ()
            ),
            uncertainty=1.0 - (sel_ev.uncertainty_lower if sel_ev else 0.0),
            estimated_cost=selected.cost_per_task,
            estimated_latency=selected.latency_per_task,
            stage_reasons=tuple(stage_reasons),
        )

    def _fail(
        self,
        task: TaskRequirement,
        rejected_profiles: list[ModelProfile],
        rejected_models: Iterable[str],
        stage_reasons: list[str],
        status: RoutingStatus,
        exclusion_reasons: dict[str, str] | None = None,
    ) -> RoutingDecision:
        return RoutingDecision(
            task_id=task.task_id,
            status=status,
            eligible_models=(),
            rejected_models=tuple(rejected_models),
            capability_gaps={
                m.model_identity: capability_gap(task.requirements, m.capabilities)
                for m in rejected_profiles
            },
            selected_model=None,
            selection_justification=(
                f"{status.value}: "
                + "; ".join(stage_reasons)
                + (
                    f" | exclusions: {exclusion_reasons}"
                    if exclusion_reasons
                    else ""
                )
            ),
            evidence_references=(),
            uncertainty=1.0,
            estimated_cost=0.0,
            estimated_latency=0.0,
            stage_reasons=tuple(stage_reasons),
        )

    # ---- Assignment optimization (batch) -------------------------------
    def assign_batch(
        self,
        tasks: list[TaskRequirement],
        models: list[ModelProfile],
        evidence_by_model: dict[str, dict[str, CapabilityEvidence]],
        criteria: QualificationCriteria,
        alpha: float = 1.0,
        beta: float = 1.0,
        gamma: float = 1.0,
        abstention_cost: float = 10.0,
        min_coverage: float = 0.0,
    ) -> dict[str, str | None]:
        """Exhaustive reference oracle for small instances.

        Binary x(t,m): task assigned to at most one model; abstention explicit.
        Minimizes sum(alpha*cost + beta*latency + gamma*failure) over
        assignments subject to eligibility, authorization, capacity.
        Returns {task_id: selected_model_id or None}.
        """
        # Precompute per (task, model) feasibility and cost.
        # Feasibility uses the shared qualification function (all requirements,
        # model/revision/provider/scope/freshness/sufficiency/level) so both
        # routing paths apply identical rules.
        options: dict[str, list[tuple[str, float]]] = {}  # task_id -> [(model_id, score)]
        for t in tasks:
            opts: list[tuple[str, float]] = []
            for m in models:
                qr = qualify_for(
                    m, evidence_by_model, t.requirements, criteria, t
                )
                if not qr.qualified or not m.authorized or m.capacity <= 0:
                    continue
                recs = evidence_by_model.get(m.model_identity, {})
                cap = next((c for c in t.requirements.exponents if c in recs), None)
                ev = recs[cap] if cap else None
                failure = 1.0 - (ev.uncertainty_lower if ev else 1.0)
                score = alpha * m.cost_per_task + beta * m.latency_per_task + gamma * failure
                opts.append((m.model_identity, score))
            options[t.task_id] = opts

        best_assignment: dict[str, str | None] = {t.task_id: None for t in tasks}
        best_total = None

        # capacity tracking
        task_list = [t.task_id for t in tasks]
        # limit exhaustive explosion: only sensible for small instances
        if len(task_list) > 12:
            raise ValueError("batch too large for exhaustive oracle; use single-task route")

        def recurse(idx: int, assignment: dict[str, str | None], used: dict[str, int], total: float) -> None:
            nonlocal best_total, best_assignment
            if idx == len(task_list):
                coverage = sum(1 for v in assignment.values() if v is not None) / max(1, len(task_list))
                if coverage < min_coverage:
                    return
                if best_total is None or total < best_total:
                    best_total = total
                    best_assignment = dict(assignment)
                return
            tid = task_list[idx]
            # option: abstain
            assignment[tid] = None
            recurse(idx + 1, assignment, used, total + abstention_cost)
            # option: assign to each feasible model
            for mid, score in options.get(tid, []):
                if used.get(mid, 0) < self._capacity_for(models, mid):
                    assignment[tid] = mid
                    used[mid] = used.get(mid, 0) + 1
                    recurse(idx + 1, assignment, used, total + score)
                    used[mid] -= 1
                    if used[mid] == 0:
                        del used[mid]
            assignment[tid] = None

        recurse(0, {}, {}, 0.0)
        return best_assignment

    @staticmethod
    def _capacity_for(models: list[ModelProfile], model_identity: str) -> int:
        for m in models:
            if m.model_identity == model_identity:
                return m.capacity
        return 0


def demo() -> None:
    from algebraic_routing.evidence import build_evidence

    criteria = QualificationCriteria(
        ontology_version="1.0.0", min_trials=10, min_confidence=0.5,
        proficiency_lower=0.7, expert_lower=0.9, max_age_days=None,
    )
    req = CapabilityProfile({"mathematical_reasoning": 2})
    task = TaskRequirement("t1", "arithmetic", "medium", req, signature(req))

    m1 = ModelProfile("m1", "r1", "prov", CapabilityProfile({"mathematical_reasoning": 3}),
                      cost_per_task=1.0, latency_per_task=100.0, capacity=5, authorized=True)
    m2 = ModelProfile("m2", "r1", "prov", CapabilityProfile({"mathematical_reasoning": 1}),
                      cost_per_task=0.1, latency_per_task=10.0, capacity=5, authorized=True)
    m3 = ModelProfile("m3", "r1", "prov", CapabilityProfile({"mathematical_reasoning": 3}),
                      cost_per_task=1.0, latency_per_task=100.0, capacity=5, authorized=False)

    ev1 = build_evidence(
        model_identity="m1", model_revision="r1", provider="prov",
        runtime_configuration="rc", capability_id="mathematical_reasoning",
        task_family="arithmetic", difficulty_level="medium",
        num_trials=100, num_successes=90,
        evidence_provenance="ds#run1", evaluation_methodology="exact",
        applicable_context="offline", limitations="none",
        ontology_version="1.0.0",
    )
    decision = Router(criteria).route(task, [m1, m2, m3], {"m1": {"mathematical_reasoning": ev1}})
    assert decision.status == RoutingStatus.SELECTED
    assert decision.selected_model == "m1"
    assert "m2" in decision.rejected_models
    assert "m3" in decision.rejected_models
    print("router: OK")


if __name__ == "__main__":
    demo()
