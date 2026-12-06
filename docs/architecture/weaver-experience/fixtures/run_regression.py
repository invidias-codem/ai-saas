#!/usr/bin/env python3
"""WVR-PAR-01.6 / WP-3 — execute the complete negative-fixture regression suite.

Runs validate_traceability.py against every fixture under fixtures/invalid/
and the valid manifest, printing actual exit codes.
"""

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
VALIDATOR = HERE.parent / "validate_traceability.py"
INVALID = HERE / "invalid"

results = []


def run(args):
    return subprocess.run([sys.executable, str(VALIDATOR)] + args,
                          capture_output=True, text=True)


# Valid manifest must exit 0.
rc = run([str(HERE.parent / "traceability_manifest.json"),
          str(HERE.parent / "canonical_registry.json"),
          str(HERE.parent / "API_CONTRACTS.md")]).returncode
results.append(("VALID manifest (expect 0)", rc))
print(f"VALID manifest: exit {rc} (expect 0)")

for d in sorted(INVALID.iterdir()):
    if not d.is_dir():
        continue
    manifest = d / "manifest.json"
    registry = d / "registry.json"
    markdown = d / "API_CONTRACTS.md"
    args = [str(manifest), str(registry)]
    if markdown.exists():
        args.append(str(markdown))
    cp = run(args)
    results.append((d.name, cp.returncode))
    print(f"{d.name}: exit {cp.returncode} (expect 1)")

failures = [name for name, rc in results if (name.startswith("VALID") and rc != 0)
            or (not name.startswith("VALID") and rc != 1)]
print(f"\n{len(results)} fixtures executed; "
      f"{sum(1 for _, rc in results if rc == (0 if _.startswith('VALID') else 1))} as expected")
if failures:
    print(f"UNEXPECTED: {failures}")
    sys.exit(1)
print("ALL FIXTURES BEHAVE AS EXPECTED")
