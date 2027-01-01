"""Phase F — Benchmark harness and measurements.

Runs every baseline (B0-B8) plus the offline oracle (B9, retrospective only)
over a synthetic dataset, computes routing-quality and economic metrics,
verifies the H1 correctness invariant (B4 vector dominance == B6 prime
divisibility eligibility), and writes machine-readable results to results/.

The routing engine and baselines B0-B8 never see hidden outcomes; hidden
outcomes are used exclusively by the harness for retrospective measurement.
"""

from __future__ import annotations

import json
import math
import os
import random
import time
from dataclasses import asdict, dataclass
from typing import Callable

from algebraic_routing.algebra import componentwise_dominance, eligible
from algebraic_routing.evidence import QualificationCriteria
from algebraic_routing.router import ModelProfile, TaskRequirement, Router

from bench.baselines import BASELINES, b9_selector
from datasets.generator import SyntheticDataset


@dataclass
class TaskResult:
    task_id: str
    baseline: str
    selected_model: str | None
    abstained: bool
    success: bool | None          # None if abstained (no hidden outcome observed)
    cost: float
    latency: float
    decision_time_ms: float


@dataclass
class AggregateMetrics:
    baseline: str
    num_tasks: int
    attempted: int
    abstained: int
    abstention_rate: float
    successes: int
    attempts: int
    task_success_rate: float | None    # successes / attempts (None if no attempts)
    total_cost: float
    cost_per_attempted_task: float | None
    cost_per_success: float | None
    avg_latency_ms: float | None
    regret_vs_oracle_success: float | None  # oracle_success_rate - baseline_success_rate
    h1_b4_equals_b6: bool | None = None     # correctness invariant, set on B6 row


def _now_ms() -> float:
    return time.perf_counter() * 1000.0


def run_baseline_on_task(
    baseline_name: str,
    baseline_fn: Callable,
    task: TaskRequirement,
    models: list[ModelProfile],
    evidence_by_model: dict[str, object],
    criteria: QualificationCriteria,
    hidden_outcomes: dict[tuple[str, str], bool] | None = None,
    rng: random.Random | None = None,
) -> TaskResult:
    import random

    rng = rng or random.Random(1)
    start = _now_ms()
    if baseline_name == "B9_offline_oracle":
        selected = baseline_fn(task, models, evidence_by_model, criteria)
    elif baseline_name == "B0_random_eligible":
        selected = baseline_fn(task, models, evidence_by_model, criteria, rng=rng)
    else:
        selected = baseline_fn(task, models, evidence_by_model, criteria)
    decision_time_ms = _now_ms() - start

    abstained = selected is None
    cost = 0.0
    latency = 0.0
    success: bool | None = None
    if not abstained and selected is not None:
        model = next((m for m in models if m.model_identity == selected), None)
        if model is not None:
            cost = model.cost_per_task
            latency = model.latency_per_task
        if hidden_outcomes is not None:
            success = hidden_outcomes.get((selected, task.task_id), False)

    return TaskResult(
        task_id=task.task_id,
        baseline=baseline_name,
        selected_model=selected,
        abstained=abstained,
        success=success,
        cost=cost,
        latency=latency,
        decision_time_ms=decision_time_ms,
    )


def _aggregate(baseline_name: str, results: list[TaskResult], oracle_rate: float | None) -> AggregateMetrics:
    num_tasks = len(results)
    attempted = [r for r in results if not r.abstained]
    abstained = num_tasks - len(attempted)
    successes = [r for r in attempted if r.success is True]
    task_success_rate = (len(successes) / len(attempted)) if attempted else None
    total_cost = sum(r.cost for r in attempted)
    cost_per_attempted = (total_cost / len(attempted)) if attempted else None
    cost_per_success = (total_cost / len(successes)) if successes else None
    avg_latency = (sum(r.latency for r in attempted) / len(attempted)) if attempted else None
    regret = None
    if oracle_rate is not None and task_success_rate is not None:
        regret = oracle_rate - task_success_rate
    return AggregateMetrics(
        baseline=baseline_name,
        num_tasks=num_tasks,
        attempted=len(attempted),
        abstained=abstained,
        abstention_rate=abstained / num_tasks if num_tasks else 0.0,
        successes=len(successes),
        attempts=len(attempted),
        task_success_rate=task_success_rate,
        total_cost=total_cost,
        cost_per_attempted_task=cost_per_attempted,
        cost_per_success=cost_per_success,
        avg_latency_ms=avg_latency,
        regret_vs_oracle_success=regret,
    )


def run_comparison(
    dataset: SyntheticDataset,
    criteria: QualificationCriteria,
    baselines: dict[str, Callable] | None = None,
    seed: int = 0,
) -> dict:
    """Run every baseline over the dataset; return metrics + raw task results."""
    baselines = baselines or dict(BASELINES)
    rng = random.Random(seed)

    # Evidence keyed by model_id -> CapabilityEvidence for the task's required capability.
    def evidence_for(task: TaskRequirement) -> dict[str, object]:
        ev: dict[str, object] = {}
        for m in dataset.models:
            # Use the model's evidence for the first required capability, if any.
            caps = list(task.requirements.exponents.keys())
            cap = caps[0] if caps else None
            if cap and cap in dataset.evidence.get(m.model_identity, {}):
                ev[m.model_identity] = dataset.evidence[m.model_identity][cap]
        return ev

    # H1 invariant: B4 and B6 eligibility must agree on every (task, model).
    h1_violations = 0
    for t in dataset.tasks:
        for m in dataset.models:
            b4 = componentwise_dominance(t.requirements, m.capabilities)
            b6 = eligible(t.requirements, m.capabilities)
            if b4 != b6:
                h1_violations += 1

    # Oracle (B9) — retrospective, uses hidden outcomes.
    oracle_fn = b9_selector(dataset.hidden_outcomes)
    oracle_results = [
        run_baseline_on_task("B9_offline_oracle", oracle_fn, t, dataset.models,
                             evidence_for(t), criteria, dataset.hidden_outcomes, rng)
        for t in dataset.tasks
    ]
    oracle_attempted = [r for r in oracle_results if not r.abstained]
    oracle_rate = (sum(1 for r in oracle_attempted if r.success is True) / len(oracle_attempted)) if oracle_attempted else None

    all_results: list[TaskResult] = []
    metrics: list[AggregateMetrics] = []

    for name, fn in baselines.items():
        task_results = [
            run_baseline_on_task(name, fn, t, dataset.models, evidence_for(t), criteria, dataset.hidden_outcomes, rng)
            for t in dataset.tasks
        ]
        all_results.extend(task_results)
        m = _aggregate(name, task_results, oracle_rate)
        if name == "B6_prime_factor_matching":
            m.h1_b4_equals_b6 = (h1_violations == 0)
        metrics.append(m)

    return {
        "seed": seed,
        "num_models": len(dataset.models),
        "num_tasks": len(dataset.tasks),
        "description": dataset.description,
        "h1_invariant_violations": h1_violations,
        "oracle_success_rate": oracle_rate,
        "metrics": [asdict(m) for m in metrics],
        "task_results": [asdict(r) for r in all_results],
    }


def write_results(result: dict, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(result, f, indent=2)


def demo() -> None:
    from datasets.generator import generate_environment, QUAL_CRITERIA

    ds = generate_environment(seed=3, num_models=8, num_tasks=12)
    result = run_comparison(ds, QUAL_CRITERIA, seed=3)
    print(f"H1 violations: {result['h1_invariant_violations']}")
    print(f"Oracle success rate: {result['oracle_success_rate']}")
    for m in result["metrics"]:
        print(
            f"{m['baseline']:28s} succ={m['task_success_rate']} "
            f"abstain={m['abstention_rate']:.2f} cost={m['total_cost']:.3f} "
            f"regret={m['regret_vs_oracle_success']}"
        )
    write_results(result, "results/initial_comparison_seed3.json")
    print("wrote results/initial_comparison_seed3.json")


if __name__ == "__main__":
    demo()
