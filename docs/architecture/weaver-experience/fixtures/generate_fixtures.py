#!/usr/bin/env python3
"""WVR-PAR-01.7 / WP-3 — deterministic negative-fixture generator.

Produces isolated invalid fixtures under fixtures/invalid/. Each fixture is a
subdirectory containing manifest.json (+ registry.json, API_CONTRACTS.md and/or
COMPONENT_BACKEND_MAP.md as needed) plus an expected.json sidecar recording the
expected failed predicate ID and expected exit code. Every fixture fails for its
INTENDED predicate; the valid manifest exits zero.

Run from the repository root:
    python3 docs/architecture/weaver-experience/fixtures/generate_fixtures.py
"""

import copy
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
VALID_MANIFEST = HERE.parent / "traceability_manifest.json"
VALID_REGISTRY = HERE.parent / "canonical_registry.json"
VALID_MARKDOWN = HERE.parent / "API_CONTRACTS.md"
VALID_COMPONENT_MAP = HERE.parent / "COMPONENT_BACKEND_MAP.md"
OUT = HERE / "invalid"

base_m = json.loads(VALID_MANIFEST.read_text(encoding="utf-8"))
base_r = json.loads(VALID_REGISTRY.read_text(encoding="utf-8"))
by_cid = {c["cid"]: c for c in base_m["components"]}


def write(name, manifest=None, registry=None, **extra_files):
    d = OUT / name
    d.mkdir(parents=True, exist_ok=True)
    if manifest is not None:
        (d / "manifest.json").write_text(json.dumps(manifest, indent=2))
    if registry is not None:
        (d / "registry.json").write_text(json.dumps(registry, indent=2))
    for fname, content in extra_files.items():
        (d / fname).write_text(content, encoding="utf-8")
    print(f"wrote {d}")


def manifest(**overrides):
    m = copy.deepcopy(base_m)
    m.update(overrides)
    return m


def registry(**overrides):
    r = copy.deepcopy(base_r)
    r.update(overrides)
    return r


def component(cid, **overrides):
    c = copy.deepcopy(by_cid[cid])
    c.update(overrides)
    return c


def components_list():
    return [component(c["cid"]) for c in base_m["components"]]


# Fixture spec: (name, mutate_fn, expected_predicate, expected_exit, extra_files)
# mutate_fn receives (manifest_dict, registry_dict) and mutates in place.
# extra_files: dict of filename -> content generator fn.
fixtures = []


# ── Original fixtures (preserved, mutations corrected) ────────────────────

def a_duplicate(m, r):
    m["components"].append(copy.deepcopy(by_cid["GP-01"]))


fixtures.append(("fixture_a_duplicate_ids", a_duplicate, "R2.01", 1, {}))


def b_invented_endpoint(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "MAPPED"
            c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
            c["canonical_contracts"] = ["R9"]
            c["canonical_contract"] = "R9"


fixtures.append(("fixture_b_invented_endpoint", b_invented_endpoint, "V-03.01", 1, {}))


def c_missing_reverse(m, r):
    m["reverse_mapping_by_contract"] = {**base_m["reverse_mapping_by_contract"],
                                        "R8": ["AP-14"]}


fixtures.append(("fixture_c_missing_reverse_mapping", c_missing_reverse, "R6.01", 1, {}))


def d_stale_adapter(m, r):
    for c in m["components"]:
        if c["cid"] == "AP-10":
            c["link_classification"] = "MAPPED"
            c["api_contract"] = "POST /api/weaver/v1/tasks/adapter"
            c["canonical_contracts"] = ["R13"]
            c["canonical_contract"] = "R13"


fixtures.append(("fixture_d_stale_tasks_adapter", d_stale_adapter, "R9.01", 1, {}))


def e_invented_with_rid(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "MAPPED"
            c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
            c["canonical_contracts"] = ["R3"]
            c["canonical_contract"] = "R3"


fixtures.append(("fixture_e_invented_endpoint_valid_rid", e_invented_with_rid,
                 "V-03.01", 1, {}))


def f_missing_r1_orphan(m, r):
    m["reverse_mapping_by_contract"] = {k: v for k, v in
                                        base_m["reverse_mapping_by_contract"].items()
                                        if k != "R1"}
    m["orphan_contracts"] = {k: v for k, v in base_m["orphan_contracts"].items()
                             if not k.startswith("R1 ")}


fixtures.append(("fixture_f_missing_r1_orphan", f_missing_r1_orphan, "R7.03", 1, {}))


def g_unmapped_in_reverse(m, r):
    m["reverse_mapping_by_contract"] = {
        k: (list(v) + ["GP-02"] if k == "R5" else list(v))
        for k, v in base_m["reverse_mapping_by_contract"].items()}


fixtures.append(("fixture_g_unmapped_in_reverse_mapping", g_unmapped_in_reverse,
                 "R6.04", 1, {}))


def h_garbage_classification(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "GARBAGE"


fixtures.append(("fixture_h_garbage_classification", h_garbage_classification,
                 "R3.02", 1, {}))


def i_files_mapped(m, r):
    for c in m["components"]:
        if c["cid"] == "AP-05":
            c["link_classification"] = "MAPPED"


fixtures.append(("fixture_i_files_relabelled_mapped", i_files_mapped,
                 "R4.01", 1, {}))


def j_adapter_restored(m, r):
    for c in m["components"]:
        if c["cid"] == "AP-10":
            c["api_contract"] = "POST /api/weaver/v1/tasks/adapter"


fixtures.append(("fixture_j_tasks_adapter_restored", j_adapter_restored,
                 "R9.01", 1, {}))


def k_mapped_unmapped_marker(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["backend_service"] = "UNMAPPED"
            c["persistent_state"] = "UNMAPPED"


fixtures.append(("fixture_k_mapped_unmapped_marker_values", k_mapped_unmapped_marker,
                 "V-04.01", 1, {}))


def l_duplicate_op_id(m, r):
    r["composed_operations"] = r["composed_operations"] + \
        [copy.deepcopy(r["composed_operations"][0])]


fixtures.append(("fixture_l_duplicate_composed_op_id", l_duplicate_op_id,
                 "V-02.01", 1, {}))


def m_duplicate_op_path(m, r):
    dup = copy.deepcopy(r["composed_operations"][0])
    dup["operation_id"] = "OP-pulse-dup"
    r["composed_operations"] = r["composed_operations"] + [dup]


fixtures.append(("fixture_m_duplicate_composed_op_path", m_duplicate_op_path,
                 "V-02.02", 1, {}))


def n_invalid_http_method(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["api_contract"] = "FROBNICATE /api/weaver/v1/sense"


fixtures.append(("fixture_n_invalid_http_method", n_invalid_http_method,
                 "V-08.01", 1, {}))


def o_valid_method_incompatible(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["api_contract"] = "DELETE /api/weaver/v1/sense"


fixtures.append(("fixture_o_valid_method_incompatible", o_valid_method_incompatible,
                 "V-01.02", 1, {}))


def p_invented_endpoint_unmapped(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"


fixtures.append(("fixture_p_invented_endpoint_unmapped", p_invented_endpoint_unmapped,
                 "V-03.01", 1, {}))


def s_missing_authority_gate(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-01":
            c["authority_gates"] = []


fixtures.append(("fixture_s_missing_authority_gate", s_missing_authority_gate,
                 "V-06.01", 1, {}))


def t_registry_markdown_divergence(m, r):
    r["contracts"] = [{**c, "canonical_path": "/api/weaver/v1/boot"}
                      if c["contract_id"] == "R1" else c
                      for c in r["contracts"]]


fixtures.append(("fixture_t_registry_markdown_divergence", t_registry_markdown_divergence,
                 "V-05.01", 1, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8")}))


# ── New targeted fixtures ─────────────────────────────────────────────────


def u_missing_markdown(m, r):
    pass  # no markdown file → fatal exit 2


fixtures.append(("fixture_u_missing_markdown", u_missing_markdown, None, 2, {}))


def v_empty_markdown(m, r):
    pass  # empty markdown → fatal exit 2


fixtures.append(("fixture_v_empty_markdown", v_empty_markdown, None, 2, {
    "API_CONTRACTS.md": lambda: ""}))


def w_missing_registry_row(m, r):
    r["contracts"] = [c for c in r["contracts"] if c["contract_id"] != "R1"]


fixtures.append(("fixture_w_missing_registry_row", w_missing_registry_row,
                 "R1.02", 1, {}))


def x_duplicate_markdown_row(m, r):
    pass  # markdown generated in extra_files


fixtures.append(("fixture_x_duplicate_markdown_row", x_duplicate_markdown_row,
                 "V-07.02", 1, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8").replace(
                         "| R1 | `/bootstrap` | GET | CANONICAL |",
                         "| R1 | `/bootstrap` | GET | CANONICAL |\n"
                         "| R1 | `/bootstrap` | GET | CANONICAL |", 1)}))


def y_invalid_multi_method(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["api_contract"] = "FROBNICATE/BAD /api/weaver/v1/sense"


fixtures.append(("fixture_y_invalid_multi_method", y_invalid_multi_method,
                 "V-08.01", 1, {}))


def z_incompatible_secondary_method(m, r):
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["api_contract"] = "GET/DELETE /api/weaver/v1/sense"


fixtures.append(("fixture_z_incompatible_secondary_method", z_incompatible_secondary_method,
                 "V-01.02", 1, {}))


def aa_component_map_divergence(m, r):
    pass  # component map generated in extra_files


fixtures.append(("fixture_aa_component_map_divergence", aa_component_map_divergence,
                 "V-10.05", 1, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8"),
                     "COMPONENT_BACKEND_MAP.md": lambda: VALID_COMPONENT_MAP.read_text(
                         encoding="utf-8").replace(
                         "components/explore/explore-config.tsx | UNMAPPED | UNMAPPED |",
                         "components/explore/explore-config.tsx | GET /api/weaver/v1/sense | UNMAPPED |", 1)}))


def ab_wrong_predicate(m, r):
    # Invalid method declaration (V-08.01) but expected predicate V-01.01:
    # the runner must flag this as a wrong-predicate failure.
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["api_contract"] = "FROBNICATE /api/weaver/v1/sense"


fixtures.append(("fixture_ab_wrong_predicate", ab_wrong_predicate,
                 "V-08.01", 1, {}))


def ac_missing_component_map(m, r):
    pass  # no COMPONENT_BACKEND_MAP.md → fatal exit 2


fixtures.append(("fixture_ac_missing_component_map", ac_missing_component_map,
                 None, 2, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8")}))


def ad_empty_component_map(m, r):
    pass  # empty COMPONENT_BACKEND_MAP.md → fatal exit 2


fixtures.append(("fixture_ad_empty_component_map", ad_empty_component_map,
                 None, 2, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8"),
                     "COMPONENT_BACKEND_MAP.md": lambda: ""}))


def ae_missing_component_row(m, r):
    pass  # GP-01 row removed → V-10.02


fixtures.append(("fixture_ae_missing_component_row", ae_missing_component_row,
                 "V-10.02", 1, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8"),
                     "COMPONENT_BACKEND_MAP.md": lambda: VALID_COMPONENT_MAP.read_text(
                         encoding="utf-8").replace(
                         "| GP-01 | Pulse expression |", "", 1)}))


def af_duplicate_component_row(m, r):
    pass  # GP-01 row duplicated → V-10.03


fixtures.append(("fixture_af_duplicate_component_row", af_duplicate_component_row,
                 "V-10.03", 1, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8"),
                     "COMPONENT_BACKEND_MAP.md": lambda: VALID_COMPONENT_MAP.read_text(
                         encoding="utf-8").replace(
                         "| GP-01 | Pulse expression | Express current pulse/mood/state | Pulse input state (local) | Pulse record (user-scoped) | app/api/memory/events/route.ts | POST /api/weaver/v1/pulse | memory_bank / wm_events |",
                         "| GP-01 | Pulse expression | Express current pulse/mood/state | Pulse input state (local) | Pulse record (user-scoped) | app/api/memory/events/route.ts | POST /api/weaver/v1/pulse | memory_bank / wm_events |\n| GP-01 | Pulse expression | Express current pulse/mood/state | Pulse input state (local) | Pulse record (user-scoped) | app/api/memory/events/route.ts | POST /api/weaver/v1/pulse | memory_bank / wm_events |",
                         1)}))


def ag_wrong_component_endpoint(m, r):
    # GP-02 (manifest UNMAPPED) assigned POST /pulse (GP-01's route) → V-10.05
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["api_contract"] = "POST /api/weaver/v1/pulse"


fixtures.append(("fixture_ag_wrong_component_endpoint", ag_wrong_component_endpoint,
                 "V-10.05", 1, {
                     "API_CONTRACTS.md": lambda: VALID_MARKDOWN.read_text(
                         encoding="utf-8"),
                     "COMPONENT_BACKEND_MAP.md": lambda: VALID_COMPONENT_MAP.read_text(
                         encoding="utf-8").replace(
                         "| GP-02 | Discover mode | Browse recommended discoveries | Discover feed state | Discovery items | UNMAPPED | UNMAPPED |",
                         "| GP-02 | Discover mode | Browse recommended discoveries | Discover feed state | Discovery items | POST /api/weaver/v1/pulse | UNMAPPED |",
                         1)}))


for name, mutate, expected_predicate, expected_exit, extra in fixtures:
    m = manifest()
    r = registry()
    mutate(m, r)
    extra_files = {}
    for fname, gen in extra.items():
        extra_files[fname] = gen()
    write(name, manifest=m, registry=r, **extra_files)
    # Stash expected predicate/exit in a sidecar for the runner.
    (OUT / name / "expected.json").write_text(json.dumps({
        "expected_predicate": expected_predicate,
        "expected_exit": expected_exit,
    }, indent=2))

print("all fixtures generated")
