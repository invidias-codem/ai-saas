"""Phase C3 — Pre-registered economic objectives (frozen before held-out execution).

Two objectives, explicitly NOT interchangeable:
  1. Expected net utility  = P(success) * value - cost - latency_cost - failure_penalty
  2. Successful completions per unit cost at matched coverage

All parameters frozen below. Abstention penalty is NOT tuned to force a
favorable execution rate.
"""
from __future__ import annotations

from dataclasses import dataclass

# --- Frozen parameter grid (pre-registered) --------------------------------
ALPHA_COST = 1.0          # execution cost weight (historical objective)
BETA_LATENCY = 0.01       # latency weight (ms -> cost units; 100ms = 1.0)
GAMMA_FAILURE = 5.0       # failure penalty weight (historical objective)
VALUE_SUCCESS = 10.0      # value of a successful completion
ABSTENTION_PENALTY = 2.0  # cost of abstaining (historical objective)
MIN_COVERAGE = 0.80       # reliability requirement: minimum coverage
CONFIDENCE = 0.95         # paired CI confidence
SEEDS = [1, 2, 3, 4, 5]   # independent evaluation seeds
BOOTSTRAP_REPS = 2000     # bootstrap reps for paired CIs
BOOTSTRAP_SEED = 7        # bootstrap RNG seed

# Representation ceiling (Phase B security boundary, preserved)
MAX_CODE_BITS = 2048

# --- Utility-aligned variant (separate from the historical objective) ------
# Minimizing cost + 0.01*latency_ms + 15*(1-p) with abstention cost 12 exactly
# maximizes net utility; each loss equals 10 minus the action's utility.
# This is a distinct comparator, not a retune of the historical objective.
UTILITY_ALPHA_COST = 1.0
UTILITY_BETA_LATENCY = 0.01
UTILITY_GAMMA_FAILURE = 15.0
UTILITY_VALUE_SUCCESS = 10.0
UTILITY_ABSTENTION_PENALTY = 12.0


def expected_net_utility(
    p_success: float,
    cost: float,
    latency_ms: float,
    failure_penalty: float = GAMMA_FAILURE,
    value: float = VALUE_SUCCESS,
    abstained: bool = False,
) -> float:
    """Expected net utility of a routing decision.

    Abstained decision: utility = -ABSTENTION_PENALTY (opportunity cost only).
    Attempted: P(success)*value - cost - latency_cost - failure_penalty*P(failure).
    """
    if abstained:
        return -ABSTENTION_PENALTY
    latency_cost = BETA_LATENCY * latency_ms
    p_fail = 1.0 - p_success
    return (
        p_success * value
        - ALPHA_COST * cost
        - latency_cost
        - failure_penalty * p_fail
    )


def utility_aligned_net_utility(
    p_success: float,
    cost: float,
    latency_ms: float,
    abstained: bool = False,
) -> float:
    """Utility-aligned net utility (separate comparator).

    cost + 0.01*latency_ms + 15*(1-p), abstention cost 12. Each loss equals
    10 minus the action's utility. Distinct from the historical objective;
    not a retune of it.
    """
    if abstained:
        return -UTILITY_ABSTENTION_PENALTY
    return (
        UTILITY_VALUE_SUCCESS * p_success
        - UTILITY_ALPHA_COST * cost
        - UTILITY_BETA_LATENCY * latency_ms
        - UTILITY_GAMMA_FAILURE * (1.0 - p_success)
    )


def completions_per_unit_cost(
    successes: int,
    total_cost: float,
    coverage: float,
    min_coverage: float = MIN_COVERAGE,
) -> float:
    """Successful completions per unit cost, only valid at matched coverage.

    Returns 0.0 if coverage below min_coverage (objective undefined).
    """
    if coverage < min_coverage:
        return 0.0
    if total_cost <= 0.0:
        return 0.0
    return successes / total_cost


@dataclass(frozen=True)
class TaskMetric:
    task_id: str
    baseline: str
    selected: str | None
    abstained: bool
    success: bool | None          # None if abstained (hidden outcome unobserved)
    cost: float
    latency_ms: float
    p_success: float              # evidence-based estimate (0.0 if abstained)
    expected_utility: float
    realized_utility: float | None  # from hidden outcome (None if abstained)


def bootstrap_ci(
    diffs: list[float],
    confidence: float = CONFIDENCE,
    reps: int = BOOTSTRAP_REPS,
    seed: int = BOOTSTRAP_SEED,
) -> tuple[float, float]:
    """Bootstrap percentile CI for the mean of paired differences. Stdlib only."""
    import random

    rng = random.Random(seed)
    n = len(diffs)
    if n == 0:
        return (0.0, 0.0)
    stats: list[float] = []
    for _ in range(reps):
        total = 0.0
        for _ in range(n):
            total += diffs[rng.randrange(n)]
        stats.append(total / n)
    stats.sort()
    alpha = 1.0 - confidence
    lo = stats[max(0, int(alpha / 2 * reps))]
    hi = stats[min(reps - 1, int((1.0 - alpha / 2) * reps))]
    return (lo, hi)


def summarize(values: list[float]) -> dict[str, float]:
    """Mean, std, min, max. Stdlib only."""
    import statistics

    n = len(values)
    if n == 0:
        return {"mean": 0.0, "std": 0.0, "min": 0.0, "max": 0.0, "n": 0}
    return {
        "mean": statistics.fmean(values),
        "std": statistics.pstdev(values) if n > 1 else 0.0,
        "min": min(values),
        "max": max(values),
        "n": n,
    }
