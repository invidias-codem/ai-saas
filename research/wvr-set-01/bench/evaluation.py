"""Phase C4 — Comparative evaluation harness with paired statistics.

Runs every baseline over seeded datasets, computes economic + quality metrics,
and reports paired differences with bootstrap confidence intervals.

Reuses existing baselines (baselines.py) and adds the three missing C4
comparators: always-abstain, highest-confidence eligible, independent greedy.
"""
from __future__ import annotations

import random
import statistics
import time
from dataclasses import dataclass
from typing import Callable

from algebraic_routing.algebra import CapabilityProfile, eligible, signature
from algebraic_routing.evidence import CapabilityEvidence, QualificationCriteria
from algebraic_routing.router import ModelProfile, TaskRequirement, Router

from bench.economic import (
    SEEDS,
    ABSTENTION_PENALTY,
    ALPHA_COST,
    BETA_LATENCY,
    GAMMA_FAILURE,
    VALUE_SUCCESS,
    expected_net_utility,
    summarize,
    bootstrap_ci,
    utility_aligned_net_utility,
)

Baseline = Callable[
    [TaskRequirement, list[ModelProfile], dict[str, CapabilityEvidence], QualificationCriteria],
    str | None,
]


# ---- New C4 comparators ----------------------------------------------------
def b_always_abstain(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Always abstain: zero cost, zero coverage, baseline floor."""
    return None


def b_highest_confidence(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Eligible, authorized model with highest evidence lower bound."""
    best: str | None = None
    best_conf = -1.0
    best_cost = float("inf")
    for m in models:
        if not m.authorized:
            continue
        if not eligible(task.requirements, m.capabilities):
            continue
        ev = evidence_by_model.get(m.model_identity)
        conf = ev.uncertainty_lower if ev else 0.0
        if conf > best_conf or (conf == best_conf and m.cost_per_task < best_cost):
            best_conf = conf
            best_cost = m.cost_per_task
            best = m.model_identity
    return best


def b_independent_greedy(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Per-task greedy: max expected net utility, no global capacity coordination."""
    best: str | None = None
    best_util = float("-inf")
    for m in models:
        if not m.authorized or m.capacity <= 0:
            continue
        if not eligible(task.requirements, m.capabilities):
            continue
        ev = evidence_by_model.get(m.model_identity)
        p = ev.uncertainty_lower if ev else 0.0
        util = expected_net_utility(
            p, m.cost_per_task, m.latency_per_task, abstained=False
        )
        abstain_util = expected_net_utility(0.0, 0.0, 0.0, abstained=True)
        if util > best_util and util > abstain_util:
            best_util = util
            best = m.model_identity
    return best


def b_utility_aligned(
    task, models, evidence_by_model, criteria
) -> str | None:
    """Per-task greedy on the utility-aligned objective (separate comparator).

    Maximizes cost + 0.01*latency + 15*(1-p) net utility; abstains when
    abstention (cost 12) beats execution. Same p estimate across comparators.
    """
    best: str | None = None
    best_util = float("-inf")
    abstain_util = utility_aligned_net_utility(0.0, 0.0, 0.0, abstained=True)
    for m in models:
        if not m.authorized or m.capacity <= 0:
            continue
        if not eligible(task.requirements, m.capabilities):
            continue
        recs = evidence_by_model.get(m.model_identity, {})
        cap = next((c for c in task.requirements.exponents if c in recs), None)
        ev = recs[cap] if cap else None
        p = ev.uncertainty_lower if ev else 0.0
        util = utility_aligned_net_utility(
            p, m.cost_per_task, m.latency_per_task, abstained=False
        )
        if util > best_util and util > abstain_util:
            best_util = util
            best = m.model_identity
    return best



ALL_BASELINES: dict[str, Baseline | None] = {
    "always_abstain": b_always_abstain,
    "fixed_qualified": None,
    "lowest_cost_eligible": None,
    "highest_confidence": b_highest_confidence,
    "independent_greedy": b_independent_greedy,
    "utility_aligned": b_utility_aligned,
    "capacity_global": None,
    "b9_offline_oracle": None,
}


def _populate_existing() -> None:
    from bench.baselines import (
        b1_fixed_general_purpose,
        b2_lowest_cost,
        b8_capacity_assignment,
        b9_selector,
    )
    ALL_BASELINES["fixed_qualified"] = b1_fixed_general_purpose
    ALL_BASELINES["lowest_cost_eligible"] = b2_lowest_cost
    ALL_BASELINES["capacity_global"] = b8_capacity_assignment
    ALL_BASELINES["b9_offline_oracle"] = b9_selector({})  # bound at runtime per dataset


_populate_existing()


@dataclass
class RunResult:
    baseline: str
    seed: int
    coverage: float          # attempted / total
    selective_accuracy: float  # successes / attempted (0.0 if no attempts)
    task_success_rate: float # successes / total
    total_cost: float
    avg_latency_ms: float
    avg_expected_utility: float
    avg_realized_utility: float | None
    regret_vs_oracle: float | None
    abstention_rate: float
    num_tasks: int


def _evidence_for(models, task: TaskRequirement) -> dict[str, object]:
    """Per-model evidence for the task's first required capability."""
    ev: dict[str, object] = {}
    caps = list(task.requirements.exponents.keys())
    cap = caps[0] if caps else None
    for m in models:
        if cap and cap in getattr(m, "_evidence_map", {}):
            ev[m.model_identity] = m._evidence_map[cap]
    return ev


def evaluate(
    dataset,
    baseline_name: str,
    baseline_fn: Baseline,
    criteria: QualificationCriteria,
    hidden_outcomes: dict[tuple[str, str], bool],
    seed: int,
) -> RunResult:
    """Run one baseline over one dataset; return aggregated metrics."""
    rng = random.Random(seed)

    def evidence_for(task: TaskRequirement) -> dict[str, object]:
        """Full nested evidence: {model_id: {capability: CapabilityEvidence}}.

        Both routing paths and every comparator now apply the shared
        qualification function over ALL required capabilities, so the harness
        must supply the complete per-model evidence map rather than a single
        record chosen by requirement insertion order.
        """
        ev: dict[str, object] = {}
        for m in dataset.models:
            ev[m.model_identity] = dataset.evidence.get(m.model_identity, {})
        return ev

    # Oracle success rate (B9 retrospective), computed from hidden outcomes.
    oracle_rate = None
    if baseline_name == "b9_offline_oracle":
        oracle_attempted = 0
        oracle_successes = 0
        for t in dataset.tasks:
            best_p = -1.0
            best_found = False
            for m in dataset.models:
                if m.authorized and eligible(t.requirements, m.capabilities):
                    p = 1.0 if hidden_outcomes.get((m.model_identity, t.task_id), False) else 0.0
                    if p > best_p:
                        best_p = p
                        best_found = True
            if best_found:
                oracle_attempted += 1
                if best_p > 0.5:
                    oracle_successes += 1
        oracle_rate = (oracle_successes / oracle_attempted) if oracle_attempted else None

    total_cost = 0.0
    total_latency = 0.0
    total_expected_util = 0.0
    total_realized_util = 0.0
    attempted = 0
    successes = 0
    realized_count = 0

    for t in dataset.tasks:
        ev = evidence_for(t)
        start = time.perf_counter()
        if baseline_name == "b9_offline_oracle":
            # Retrospective oracle: hidden outcomes select best-known model.
            selected = None
            best_p = -1.0
            for m in dataset.models:
                if m.authorized and eligible(t.requirements, m.capabilities):
                    p = 1.0 if hidden_outcomes.get((m.model_identity, t.task_id), False) else 0.0
                    if p > best_p:
                        best_p = p
                        selected = m.model_identity
        else:
            selected = baseline_fn(t, dataset.models, ev, criteria)
        decision_ms = (time.perf_counter() - start) * 1000.0

        abstained = selected is None
        model = next((m for m in dataset.models if m.model_identity == selected), None) if selected else None
        cost = model.cost_per_task if model else 0.0
        latency = model.latency_per_task if model else 0.0
        p_success = 0.0
        success = None
        if model is not None:
            attempted += 1
            total_cost += cost
            total_latency += latency
            req_cap = list(t.requirements.exponents.keys())[0] if t.requirements.exponents else None
            ev_m = dataset.evidence.get(model.model_identity, {}).get(req_cap)
            p_success = ev_m.uncertainty_lower if ev_m else 0.0
            success = hidden_outcomes.get((model.model_identity, t.task_id), False)
            if success:
                successes += 1
            realized_count += 1
            total_realized_util += (
                (1.0 if success else 0.0) * VALUE_SUCCESS
                - ALPHA_COST * cost
                - BETA_LATENCY * latency
            )
        total_expected_util += expected_net_utility(
            p_success, cost, latency, abstained=abstained
        )

    n = len(dataset.tasks)
    coverage = attempted / n if n else 0.0
    selective_accuracy = (successes / attempted) if attempted else 0.0
    task_success_rate = successes / n if n else 0.0
    avg_latency = total_latency / attempted if attempted else 0.0
    avg_exp_util = total_expected_util / n if n else 0.0
    avg_real_util = (total_realized_util / realized_count) if realized_count else None
    regret = None
    if oracle_rate is not None:
        regret = oracle_rate - task_success_rate

    return RunResult(
        baseline=baseline_name,
        seed=seed,
        coverage=coverage,
        selective_accuracy=selective_accuracy,
        task_success_rate=task_success_rate,
        total_cost=total_cost,
        avg_latency_ms=avg_latency,
        avg_expected_utility=avg_exp_util,
        avg_realized_utility=avg_real_util,
        regret_vs_oracle=regret,
        abstention_rate=1.0 - coverage,
        num_tasks=n,
    )


def paired_compare(
    results_a: list[RunResult],
    results_b: list[RunResult],
    metric: str = "avg_expected_utility",
) -> dict:
    """Paired difference (a - b) with bootstrap CI, matched by seed."""
    by_seed_a = {r.seed: r for r in results_a}
    by_seed_b = {r.seed: r for r in results_b}
    common = sorted(set(by_seed_a) & set(by_seed_b))
    diffs = [getattr(by_seed_a[s], metric) - getattr(by_seed_b[s], metric) for s in common]
    summary = summarize(diffs)
    lo, hi = bootstrap_ci(diffs)
    return {
        "metric": metric,
        "n_seeds": len(common),
        "mean_diff": summary["mean"],
        "std_diff": summary["std"],
        "ci_lower": lo,
        "ci_upper": hi,
        "significant": (lo > 0) or (hi < 0),
    }


def demo() -> None:
    """Smoke run on a tiny environment."""
    from datasets.generator import generate_environment, QUAL_CRITERIA

    ds = generate_environment(seed=1, num_models=6, num_tasks=8)
    ho = ds.hidden_outcomes
    r = evaluate(ds, "always_abstain", ALL_BASELINES["always_abstain"], QUAL_CRITERIA, ho, seed=1)
    assert r.coverage == 0.0
    assert r.abstention_rate == 1.0
    r2 = evaluate(ds, "lowest_cost_eligible", ALL_BASELINES["lowest_cost_eligible"], QUAL_CRITERIA, ho, seed=1)
    assert 0.0 <= r2.coverage <= 1.0
    ci = paired_compare([r], [r2], "avg_expected_utility")
    assert ci["n_seeds"] == 1
    print("evaluation: OK")


if __name__ == "__main__":
    demo()
