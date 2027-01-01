"""Run initial controlled comparisons across seeds and environments."""
from bench.harness import run_comparison, write_results
from datasets.generator import generate_environment, QUAL_CRITERIA

configs = [
    (1, 0.15, False, "baseline"),
    (2, 0.15, False, "baseline"),
    (3, 0.15, False, "baseline"),
    (4, 0.35, True, "harsh-noise-stale"),
    (5, 0.35, True, "harsh-noise-stale"),
]
for seed, noise, stale, desc in configs:
    ds = generate_environment(
        seed=seed, num_models=10, num_tasks=30, noise=noise,
        stale_evidence=stale, description=desc,
    )
    res = run_comparison(ds, QUAL_CRITERIA, seed=seed)
    fname = "results/comparison_%s_seed%d.json" % (desc, seed)
    write_results(res, fname)
    print("%s: H1_violations=%d oracle=%.3f" % (fname, res["h1_invariant_violations"], res["oracle_success_rate"]))
    for m in res["metrics"]:
        print("   %-28s succ=%s abstain=%.2f cost=%.3f regret=%s" % (
            m["baseline"], m["task_success_rate"], m["abstention_rate"],
            m["total_cost"], m["regret_vs_oracle_success"],
        ))
