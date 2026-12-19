"""Phase D — Bounded progressive scaling (read-only measurement).

Tiers:
  D1: 4 models,  4 dims,   100 tasks
  D2: 16 models, 8 dims, 1,000 tasks
  D3: 64 models, 16 dims, 5,000 tasks
  D4: 128 models, 32 dims, 10,000 tasks

Resource limits (enforced):
  CPU-only, 1 worker, <=512 MiB RSS, <=5 min/config, <=30 min total,
  <=100 MiB new artifacts, stream task batches, MAX_CODE_BITS=2048.

Measures per tier:
  encode/decode/eligible throughput (prime signature vs vector dominance vs bitset),
  end-to-end routing latency, peak memory, serialized representation size.

Stdlib only. Writes JSON to stdout. Exits nonzero on limit violation.
"""
from __future__ import annotations

import json
import math
import os
import random
import resource
import sys
import time
import tracemalloc

sys.path.insert(0, "/Users/jjem/Projects/ai-saas/research/wvr-set-01/src")

from algebraic_routing.pairing import pair, unpair, encode_vector, decode_vector, VectorSchema, PairingError, MAX_CODE_BITS  # noqa: E402

# --- Resource limits -------------------------------------------------------
MAX_RSS_MIB = 512
MAX_CONFIG_SEC = 300
MAX_TOTAL_SEC = 1800
MAX_ARTIFACT_MIB = 100
BATCH_SIZE = 200  # stream tasks in batches


def primes_upto(n: int) -> list[int]:
    """First n primes. Stdlib sieve."""
    primes: list[int] = []
    candidate = 2
    while len(primes) < n:
        is_prime = True
        for p in primes:
            if p * p > candidate:
                break
            if candidate % p == 0:
                is_prime = False
                break
        if is_prime:
            primes.append(candidate)
        candidate += 1
    return primes


PRIMES = primes_upto(32)  # enough for D4's 32 dims


def rss_mib() -> float:
    """Resident set size in MiB (best-effort, cross-platform)."""
    usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # Linux: ru_maxrss in KB; macOS: in bytes.
    if usage > 1 << 22:  # likely bytes (macOS)
        return usage / (1024 * 1024)
    return usage / 1024  # KB -> MiB


# --- Synthetic workload generator (streaming) ------------------------------
def make_models(rng: random.Random, num_models: int, dim: int) -> list:
    """Models with random capability exponents (0-3) across dim capabilities."""
    caps = [f"cap-{i}" for i in range(dim)]
    prime_for = {c: PRIMES[i] for i, c in enumerate(caps)}
    models = []
    for i in range(num_models):
        exps = {c: rng.randint(0, 3) for c in caps}
        models.append(
            dict(
                identity=f"m-{i}",
                exps=exps,
                cost=rng.uniform(0.1, 1.0),
                latency=rng.uniform(20.0, 200.0),
                capacity=rng.randint(1, 10),
                authorized=rng.random() > 0.1,
                prime_for=prime_for,
                caps=caps,
            )
        )
    return models


def make_task(rng: random.Random, task_id: str, dim: int) -> dict:
    caps = [f"cap-{i}" for i in range(dim)]
    req_caps = rng.sample(caps, rng.randint(1, min(3, dim)))
    exps = {c: rng.randint(1, 2) for c in req_caps}
    return dict(id=task_id, exps=exps, req_caps=req_caps, caps=caps)


# --- Representations -------------------------------------------------------
def req_signature(req_exps: dict, caps: list, prime_for: dict) -> int:
    n = 1
    for c in caps:
        e = req_exps.get(c, 0)
        if e > 0:
            n *= prime_for[c] ** e
    return n


def model_signature(m: dict) -> int:
    n = 1
    for c in m["caps"]:
        e = m["exps"].get(c, 0)
        if e > 0:
            n *= m["prime_for"][c] ** e
    return n


def bitset_mask(exps: dict, caps: list) -> int:
    mask = 0
    for i, c in enumerate(caps):
        e = exps.get(c, 0)
        if e > 0:
            mask |= 1 << i
    return mask


# --- Microbenchmarks -------------------------------------------------------
def bench_encode_decode(rng, dim: int, reps: int) -> dict:
    """Real call counts + round-trip assert + repeated timing windows.

    Withdraws the historical fake rates (one call, 2000 numerator).
    """
    values = [rng.randint(0, 10**6) for _ in range(dim)]
    schema = VectorSchema(dimension=dim, version="1.0.0")
    try:
        code = encode_vector(values, schema)
        # Round-trip assertion: decode(encode(x)) == x.
        assert decode_vector(code, schema) == values, "round-trip failed"

        tracemalloc.start()
        t0 = time.perf_counter()
        for _ in range(reps):
            encode_vector(values, schema)
        t_enc = time.perf_counter() - t0
        t0 = time.perf_counter()
        for _ in range(reps):
            decode_vector(code, schema)
        t_dec = time.perf_counter() - t0
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        return {
            "dimension": dim,
            "actual_encode_calls": reps,
            "actual_decode_calls": reps,
            "encode_sec": round(t_enc, 6),
            "decode_sec": round(t_dec, 6),
            "encode_per_sec": round(reps / t_enc, 1) if t_enc else 0,
            "decode_per_sec": round(reps / t_dec, 1) if t_dec else 0,
            "code_bits": code.bit_length(),
            "peak_memory_bytes": peak,
            "serialize_min_bytes": len(code.to_bytes((code.bit_length() + 7) // 8, "big")),
            "rejected": False,
            "round_trip_ok": True,
        }
    except PairingError:
        tracemalloc.stop()
        return {
            "dimension": dim,
            "actual_encode_calls": 0,
            "actual_decode_calls": 0,
            "rejected": True,
            "reason": f"sequential encoding exceeds MAX_CODE_BITS={MAX_CODE_BITS}",
            "round_trip_ok": False,
        }


def bench_eligibility(rng, models, dim: int, reps: int) -> dict:
    """Throughput: prime signature vs vector dominance vs bitset."""
    # Build requirement signatures / masks / vectors once.
    req_exps = {c: rng.randint(1, 2) for c in rng.sample([f"cap-{i}" for i in range(dim)], min(3, dim))}
    caps = [f"cap-{i}" for i in range(dim)]
    prime_for = {c: PRIMES[i] for i, c in enumerate(caps)}
    req_sig = req_signature(req_exps, caps, prime_for)
    req_vec = {c: req_exps.get(c, 0) for c in caps}
    req_mask = bitset_mask(req_exps, caps)

    model_sigs = [model_signature(m) for m in models]
    model_vecs = [{c: m["exps"].get(c, 0) for c in caps} for m in models]
    model_masks = [bitset_mask(m["exps"], caps) for m in models]

    n_pairs = min(reps, len(models))
    idxs = [rng.randrange(len(models)) for _ in range(n_pairs)]

    def dominates_raw(req_vec, model_vec):
        return all(model_vec.get(c, 0) >= req_vec.get(c, 0) for c in req_vec)

    # Level-aware equivalence: prime signature (divisibility) must agree with
    # vector dominance (componentwise) on every compared pair. A presence
    # bitset discards levels, so it is NOT level-aware; equivalence is tested
    # between signature and dominance before speed is compared.
    equivalence_ok = True
    for i in idxs:
        sig = (req_sig > 0) and (model_sigs[i] % req_sig == 0)
        dom = dominates_raw(req_vec, model_vecs[i])
        if sig != dom:
            equivalence_ok = False
            break

    # Prime signature divides
    t0 = time.perf_counter()
    for i in idxs:
        _ = (req_sig > 0) and (model_sigs[i] % req_sig == 0)
    t_sig = time.perf_counter() - t0

    # Vector dominance
    t0 = time.perf_counter()
    for i in idxs:
        _ = dominates_raw(req_vec, model_vecs[i])
    t_dom = time.perf_counter() - t0

    # Bitset
    t0 = time.perf_counter()
    for i in idxs:
        _ = (req_mask & ~model_masks[i]) == 0
    t_bitset = time.perf_counter() - t0

    return {
        "dimension": dim,
        "pairs": n_pairs,
        "level_aware_equivalence_ok": equivalence_ok,
        "signature_sec": round(t_sig, 6),
        "dominance_sec": round(t_dom, 6),
        "bitset_sec": round(t_bitset, 6),
        "signature_per_sec": round(n_pairs / t_sig, 1) if t_sig else 0,
        "dominance_per_sec": round(n_pairs / t_dom, 1) if t_dom else 0,
        "bitset_per_sec": round(n_pairs / t_bitset, 1) if t_bitset else 0,
        "bitset_presence_only": True,
    }


def bench_routing(rng, models, dim: int, num_tasks: int) -> dict:
    """End-to-end routing latency (6-stage logic), streaming batches.

    Ontology-free: uses raw exponent vectors so it works at any dimension.
    Same stages as Router.route(): validate, evidence, eligibility,
    authorization, capacity, optimize. Selects min cost+latency+failure.
    """
    caps = [f"cap-{i}" for i in range(dim)]
    prime_for = {c: PRIMES[i] for i, c in enumerate(caps)}

    # Evidence: model -> {cap: (num_trials, num_successes)}; Wilson lower bound.
    ev_by_model = {}
    for m in models:
        ev_by_model[m["identity"]] = {"cap-0": (50, 45)}

    def wilson_lower(successes: int, trials: int) -> float:
        if trials <= 0:
            return 0.0
        z = 1.96
        phat = successes / trials
        denom = 1.0 + z * z / trials
        center = (phat + z * z / (2 * trials)) / denom
        half = (z / denom) * (phat * (1 - phat) / trials + z * z / (4 * trials * trials)) ** 0.5
        return max(0.0, center - half)

    def model_sig(m):
        n = 1
        for c in caps:
            e = m["exps"].get(c, 0)
            if e > 0:
                n *= prime_for[c] ** e
        return n

    model_sigs = [model_sig(m) for m in models]
    model_vecs = [{c: m["exps"].get(c, 0) for c in caps} for m in models]

    total_latency = 0.0
    selected = 0
    abstained = 0
    tracemalloc.start()
    t0 = time.perf_counter()
    t_cfg = time.perf_counter()

    # Stream tasks in batches; enforce RSS and per-config time limits during
    # execution; stop and report a violation rather than silently completing.
    for batch_start in range(0, num_tasks, BATCH_SIZE):
        batch_end = min(batch_start + BATCH_SIZE, num_tasks)
        for ti in range(batch_start, batch_end):
            t_start = time.perf_counter()
            t = make_task(rng, f"task-{ti}", dim)
            req_exps = dict(t["exps"])
            # Requirement signature (prime divisibility)
            req_sig = 1
            for c, e in req_exps.items():
                if e > 0:
                    req_sig *= prime_for[c] ** e
            req_vec = {c: req_exps.get(c, 0) for c in caps}

            best = None
            best_score = None
            for mi, m in enumerate(models):
                # Stage 4: authorization
                if not m["authorized"]:
                    continue
                # Stage 3: eligibility (prime divides == dominance)
                if model_sigs[mi] % req_sig != 0:
                    continue
                # Stage 5: capacity
                # (single task, capacity > 0 suffices)
                if m["capacity"] <= 0:
                    continue
                # I3: qualified evidence for a required cap
                ev = ev_by_model.get(m["identity"], {})
                cap_keys = [c for c in t["exps"] if c in ev]
                if not cap_keys:
                    continue
                cap = cap_keys[0]
                trials, successes = ev[cap]
                p_success = wilson_lower(successes, trials)
                if p_success < 0.7:  # proficiency_lower
                    continue
                # Score: cost + latency + failure
                score = m["cost"] + 0.01 * m["latency"] + 5.0 * (1.0 - p_success)
                if best_score is None or score < best_score:
                    best_score = score
                    best = m

            total_latency += time.perf_counter() - t_start
            if best is not None:
                selected += 1
            else:
                abstained += 1
        # Enforce per-config time + RSS limits during execution.
        if time.perf_counter() - t_cfg > MAX_CONFIG_SEC:
            _, peak = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            return {
                "dimension": dim,
                "num_models": len(models),
                "num_tasks": num_tasks,
                "total_sec": round(time.perf_counter() - t0, 4),
                "per_task_ms": round(total_latency * 1000 / num_tasks, 4) if num_tasks else 0,
                "selected": selected,
                "abstained": abstained,
                "peak_memory_bytes": peak,
                "blocked": True,
                "reason": f"config time limit {MAX_CONFIG_SEC}s exceeded during execution",
                "simulation": True,
            }
        if rss_mib() > MAX_RSS_MIB:
            _, peak = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            return {
                "dimension": dim,
                "num_models": len(models),
                "num_tasks": num_tasks,
                "total_sec": round(time.perf_counter() - t0, 4),
                "per_task_ms": round(total_latency * 1000 / num_tasks, 4) if num_tasks else 0,
                "selected": selected,
                "abstained": abstained,
                "peak_memory_bytes": peak,
                "blocked": True,
                "reason": f"rss limit {MAX_RSS_MIB}MiB exceeded during execution",
                "simulation": True,
            }

    total_sec = time.perf_counter() - t0
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    return {
        "dimension": dim,
        "num_models": len(models),
        "num_tasks": num_tasks,
        "total_sec": round(total_sec, 4),
        "per_task_ms": round(total_latency * 1000 / num_tasks, 4) if num_tasks else 0,
        "selected": selected,
        "abstained": abstained,
        "peak_memory_bytes": peak,
        "blocked": False,
        "simulation": True,  # standalone simulation, not Router.route
    }


TIERS = [
    dict(id="D1", num_models=4, dim=4, num_tasks=100),
    dict(id="D2", num_models=16, dim=8, num_tasks=1000),
    dict(id="D3", num_models=64, dim=16, num_tasks=5000),
    dict(id="D4", num_models=128, dim=32, num_tasks=10000),
]


def main():
    report = {
        "phase": "D bounded progressive scaling",
        "limits": {
            "max_rss_mib": MAX_RSS_MIB,
            "max_config_sec": MAX_CONFIG_SEC,
            "max_total_sec": MAX_TOTAL_SEC,
            "max_artifact_mib": MAX_ARTIFACT_MIB,
            "max_code_bits": MAX_CODE_BITS,
            "batch_size": BATCH_SIZE,
        },
        "tiers": {},
        "violations": [],
        "blocked": [],
    }

    t_total = time.perf_counter()
    for tier in TIERS:
        t_cfg = time.perf_counter()
        tid = tier["id"]
        rng = random.Random(42)  # fixed seed per tier
        models = make_models(rng, tier["num_models"], tier["dim"])

        # enforce RSS before starting
        if rss_mib() > MAX_RSS_MIB:
            report["blocked"].append({tid: "rss_limit_before_start"})
            continue

        tier_start = time.perf_counter()
        # Microbenchmarks
        enc = bench_encode_decode(rng, tier["dim"], reps=2000)
        elig = bench_eligibility(rng, models, tier["dim"], reps=2000)

        # Full routing
        route = bench_routing(rng, models, tier["dim"], tier["num_tasks"])

        cfg_sec = time.perf_counter() - tier_start
        tier_rss = rss_mib()

        tier_result = {
            "num_models": tier["num_models"],
            "dimension": tier["dim"],
            "num_tasks": tier["num_tasks"],
            "encode_decode": enc,
            "eligibility": elig,
            "routing": route,
            "config_sec": round(cfg_sec, 2),
            "peak_rss_mib": round(tier_rss, 2),
        }

        # Limit checks
        if cfg_sec > MAX_CONFIG_SEC:
            report["violations"].append({tid: f"config_time {cfg_sec:.1f}s > {MAX_CONFIG_SEC}s"})
        if tier_rss > MAX_RSS_MIB:
            report["violations"].append({tid: f"rss {tier_rss:.1f}MiB > {MAX_RSS_MIB}MiB"})
        report["tiers"][tid] = tier_result

    total_sec = time.perf_counter() - t_total
    report["total_sec"] = round(total_sec, 2)
    if total_sec > MAX_TOTAL_SEC:
        report["violations"].append({"total": f"{total_sec:.1f}s > {MAX_TOTAL_SEC}s"})

    print(json.dumps(report, indent=2))
    return 0 if not report["violations"] and not report["blocked"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
