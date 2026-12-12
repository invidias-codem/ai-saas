#!/usr/bin/env python3
"""WVR-PAR-01.7 / WP-3 — execute the complete negative-fixture regression suite.

Runs validate_traceability.py against every fixture under fixtures/invalid/
and the valid manifest, verifying BOTH the expected exit code AND the intended
failed predicate ID. Rejects any missing expected fixture.

Usage:
    python3 docs/architecture/weaver-experience/fixtures/run_regression.py
"""

import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
VALIDATOR = HERE.parent / "validate_traceability.py"
INVALID = HERE / "invalid"

VALID_MANIFEST = HERE.parent / "traceability_manifest.json"
VALID_REGISTRY = HERE.parent / "canonical_registry.json"
VALID_MARKDOWN = HERE.parent / "API_CONTRACTS.md"
VALID_COMPONENT_MAP = HERE.parent / "COMPONENT_BACKEND_MAP.md"

# Every fixture that must exist. The runner rejects any missing expected fixture
# (V-09: reject missing expected fixtures).
EXPECTED_FIXTURES = [
    "fixture_a_duplicate_ids",
    "fixture_b_invented_endpoint",
    "fixture_c_missing_reverse_mapping",
    "fixture_d_stale_tasks_adapter",
    "fixture_e_invented_endpoint_valid_rid",
    "fixture_f_missing_r1_orphan",
    "fixture_g_unmapped_in_reverse_mapping",
    "fixture_h_garbage_classification",
    "fixture_i_files_relabelled_mapped",
    "fixture_j_tasks_adapter_restored",
    "fixture_k_mapped_unmapped_marker_values",
    "fixture_l_duplicate_composed_op_id",
    "fixture_m_duplicate_composed_op_path",
    "fixture_n_invalid_http_method",
    "fixture_o_valid_method_incompatible",
    "fixture_p_invented_endpoint_unmapped",
    "fixture_s_missing_authority_gate",
    "fixture_t_registry_markdown_divergence",
    "fixture_u_missing_markdown",
    "fixture_v_empty_markdown",
    "fixture_w_missing_registry_row",
    "fixture_x_duplicate_markdown_row",
    "fixture_y_invalid_multi_method",
    "fixture_z_incompatible_secondary_method",
    "fixture_aa_component_map_divergence",
    "fixture_ab_wrong_predicate",
    "fixture_ac_missing_component_map",
    "fixture_ad_empty_component_map",
    "fixture_ae_missing_component_row",
    "fixture_af_duplicate_component_row",
    "fixture_ag_wrong_component_endpoint",
]


def run(args):
    return subprocess.run([sys.executable, str(VALIDATOR)] + args,
                          capture_output=True, text=True)


def failed_predicates(output):
    """Return the set of predicate IDs that failed ([FAIL] lines)."""
    return {m.group(1) for m in re.finditer(r"\[FAIL\]\s+(\S+)", output)}


results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    status = "PASS" if ok else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))


# ── Valid manifest must exit 0 ──────────────────────────────────────────
cp = run([str(VALID_MANIFEST), str(VALID_REGISTRY),
          str(VALID_MARKDOWN), str(VALID_COMPONENT_MAP)])
record("VALID manifest (expect 0)", cp.returncode == 0,
       f"exit={cp.returncode}")
valid_output = cp.stdout

# ── Reject missing expected fixtures (V-09) ─────────────────────────────
existing = {d.name for d in INVALID.iterdir() if d.is_dir()}
missing = sorted(set(EXPECTED_FIXTURES) - existing)
extra = sorted(existing - set(EXPECTED_FIXTURES) - {"__pycache__"})
record("No missing expected fixtures", not missing,
       f"missing={missing}" if missing else "")
record("No unexpected fixtures", not extra, f"extra={extra}" if extra else "")

# ── Run each fixture ────────────────────────────────────────────────────
for name in sorted(EXPECTED_FIXTURES):
    d = INVALID / name
    if not d.is_dir():
        continue
    expected = json.loads((d / "expected.json").read_text())
    expected_predicate = expected.get("expected_predicate")
    expected_exit = expected.get("expected_exit", 1)

    manifest = d / "manifest.json"
    registry = d / "registry.json"
    markdown = d / "API_CONTRACTS.md"
    component_map = d / "COMPONENT_BACKEND_MAP.md"
    args = [str(manifest), str(registry)]
    # Always pass the markdown path for fatal-exit fixtures (missing/empty
    # markdown must make the validator fail-closed with exit 2). Otherwise pass
    # it only when the file exists (validator then defaults to the real file).
    if markdown.exists() or expected_exit == 2:
        args.append(str(markdown))
    # Pass the component map when the fixture provides one (empty file included).
    # For the missing-component-map fixture, pass a non-existent path so the
    # validator fails closed with exit 2 instead of falling back to the real
    # component map.
    if component_map.exists():
        args.append(str(component_map))
    elif name == "fixture_ac_missing_component_map":
        args.append(str(INVALID / name / "COMPONENT_BACKEND_MAP.md"))

    cp = run(args)
    preds = failed_predicates(cp.stdout)

    exit_ok = (cp.returncode == expected_exit)
    pred_ok = (expected_predicate is None) or (expected_predicate in preds)

    record(f"{name} exit code (expect {expected_exit})", exit_ok,
           f"exit={cp.returncode}")
    if expected_predicate is not None:
        record(f"{name} failed predicate (expect {expected_predicate})", pred_ok,
               f"failed={sorted(preds)}")
    else:
        # Fatal exits (missing/empty markdown): no predicate expected.
        record(f"{name} fatal exit (no predicate)", cp.returncode >= 2,
               f"exit={cp.returncode}")

failures = [n for n, ok, _ in results if not ok]
print(f"\n{len(results)} checks executed; "
      f"{len(results) - len(failures)} passed")
if failures:
    print(f"UNEXPECTED: {failures}")
    sys.exit(1)
print("ALL REGRESSION FIXTURES BEHAVE AS EXPECTED")
