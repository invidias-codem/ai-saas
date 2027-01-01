# Reproduction instructions — WVR-SET-01 research

## Environment
- Host: macOS 12.7.6
- Python: 3.14.7 (stdlib only; no third-party dependencies)
- Repository: https://github.com/invidias-codem/ai-saas.git
- Baseline commit: `f40dc5fbb6525d26de39336d224434d422efc2a5` (verified main)
- Research branch: `research/wvr-set-01-algebraic-routing`

## Setup
```
cd /Users/jjem/Projects/ai-saas
git checkout f40dc5fbb6525d26de39336d224434d422efc2a5
git checkout -b research/wvr-set-01-algebraic-routing
# (or checkout the research branch if already fetched)
```

## Run the reference implementation self-checks
```
cd research/wvr-set-01
PYTHONPATH=src python3 src/algebraic_routing/pairing.py   # -> "pairing: OK"
PYTHONPATH=src python3 src/algebraic_routing/algebra.py   # -> "algebra: OK"
PYTHONPATH=src python3 src/algebraic_routing/evidence.py   # -> "evidence: OK"
PYTHONPATH=src python3 src/algebraic_routing/router.py     # -> "router: OK"
```

## Run the test suites (24 tests, all expected PASS)
```
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## Run the baselines demo
```
PYTHONPATH=src:. python3 bench/baselines.py
```

## Run the benchmark harness (writes results/*.json)
```
PYTHONPATH=src:. python3 bench/harness.py
PYTHONPATH=src:. python3 bench/run_initial_comparisons.py
```

## Verify the SHA-256 evidence manifest
```
cd research/wvr-set-01
shasum -a 256 -c MANIFEST.sha256
```

## Regenerate the manifest
```
cd research/wvr-set-01
find spec src tests datasets bench ontology.json ADR-wvr-set-01.md research_report.md reproduction.md -type f | sort | xargs shasum -a 256 > MANIFEST.sha256
```

## Notes
- All research code is isolated under `research/wvr-set-01/` and imports nothing from production (`lib/`, `app/`, etc.).
- No floating-point is used in pairing or capability algebra; exact integer arithmetic only.
- Randomness is seeded (`random.Random(seed)`) for deterministic reproduction.
- Hidden outcomes (B9 oracle) are used by the harness exclusively for retrospective measurement; baselines B0-B8 and the router never access them.
