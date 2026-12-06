#!/usr/bin/env python3
"""WVR-PAR-01.6 / WP-3 — deterministic negative-fixture generator.

Produces isolated invalid fixtures under fixtures/invalid/. Each fixture is a
subdirectory containing manifest.json (+ registry.json when registry-level,
+ API_CONTRACTS.md for the registry/Markdown divergence fixture). Every fixture
fails for its intended predicate; the valid manifest exits zero.

Run from the repository root:
    python3 docs/architecture/weaver-experience/fixtures/generate_fixtures.py
"""

import copy
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
VALID_MANIFEST = HERE.parent / "traceability_manifest.json"
VALID_REGISTRY = HERE.parent / "canonical_registry.json"
OUT = HERE / "invalid"

base_m = json.loads(VALID_MANIFEST.read_text(encoding="utf-8"))
base_r = json.loads(VALID_REGISTRY.read_text(encoding="utf-8"))
by_cid = {c["cid"]: c for c in base_m["components"]}


def write(name, manifest=None, registry=None, markdown=None):
    d = OUT / name
    d.mkdir(parents=True, exist_ok=True)
    if manifest is not None:
        (d / "manifest.json").write_text(json.dumps(manifest, indent=2))
    if registry is not None:
        (d / "registry.json").write_text(json.dumps(registry, indent=2))
    if markdown is not None:
        (d / "API_CONTRACTS.md").write_text(markdown, encoding="utf-8")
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


# ── Original fixtures (preserved, mutations corrected) ────────────────────

# (a) duplicate component IDs
m = manifest(components=base_m["components"] + [copy.deepcopy(by_cid["GP-01"])])
write("fixture_a_duplicate_ids", manifest=m, registry=base_r)

# (b) invented endpoint: MAPPED component references an invented path
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-02":
        c["link_classification"] = "MAPPED"
        c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
        c["canonical_contracts"] = ["R9"]
        c["canonical_contract"] = "R9"
write("fixture_b_invented_endpoint", manifest=m, registry=base_r)

# (c) missing reverse mapping: WE-08 removed from R8 consumers
m = manifest(reverse_mapping_by_contract={**base_m["reverse_mapping_by_contract"],
                                          "R8": ["AP-14"]})
write("fixture_c_missing_reverse_mapping", manifest=m, registry=base_r)

# (d) obsolete /tasks/adapter restored, AP-10 MAPPED
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "AP-10":
        c["link_classification"] = "MAPPED"
        c["api_contract"] = "POST /api/weaver/v1/tasks/adapter"
        c["canonical_contracts"] = ["R13"]
        c["canonical_contract"] = "R13"
write("fixture_d_stale_tasks_adapter", manifest=m, registry=base_r)

# (e) invented endpoint retaining a valid canonical R-ID
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-02":
        c["link_classification"] = "MAPPED"
        c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
        c["canonical_contracts"] = ["R3"]
        c["canonical_contract"] = "R3"
write("fixture_e_invented_endpoint_valid_rid", manifest=m, registry=base_r)

# (f) missing R1 orphan declaration and reverse mapping
m = manifest(
    reverse_mapping_by_contract={k: v for k, v in
                                 base_m["reverse_mapping_by_contract"].items()
                                 if k != "R1"},
    orphan_contracts={k: v for k, v in base_m["orphan_contracts"].items()
                      if not k.startswith("R1 ")},
)
write("fixture_f_missing_r1_orphan", manifest=m, registry=base_r)

# (g) UNMAPPED component inserted into an unrelated reverse mapping,
#     classification left UNMAPPED (fixture G corrected)
m = manifest(reverse_mapping_by_contract={
    k: (list(v) + ["GP-02"] if k == "R5" else list(v))
    for k, v in base_m["reverse_mapping_by_contract"].items()})
write("fixture_g_unmapped_in_reverse_mapping", manifest=m, registry=base_r)

# (h) unknown classification GARBAGE
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-02":
        c["link_classification"] = "GARBAGE"
write("fixture_h_garbage_classification", manifest=m, registry=base_r)

# (i) superseded /files endpoint relabelled MAPPED
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "AP-05":
        c["link_classification"] = "MAPPED"
write("fixture_i_files_relabelled_mapped", manifest=m, registry=base_r)

# (j) obsolete /tasks/adapter restored while AP-10 remains UNMAPPED
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "AP-10":
        c["api_contract"] = "POST /api/weaver/v1/tasks/adapter"
write("fixture_j_tasks_adapter_restored", manifest=m, registry=base_r)

# (k) MAPPED component with nonempty UNMAPPED backend/persistence values
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-04":
        c["backend_service"] = "UNMAPPED"
        c["persistent_state"] = "UNMAPPED"
write("fixture_k_mapped_unmapped_marker_values", manifest=m, registry=base_r)

# ── New isolated fixtures ─────────────────────────────────────────────────

# (l) duplicate composed operation ID
r = registry(composed_operations=base_r["composed_operations"]
             + [copy.deepcopy(base_r["composed_operations"][0])])
write("fixture_l_duplicate_composed_op_id", manifest=base_m, registry=r)

# (m) duplicate composed operation path
dup = copy.deepcopy(base_r["composed_operations"][0])
dup["operation_id"] = "OP-pulse-dup"
r = registry(composed_operations=base_r["composed_operations"] + [dup])
write("fixture_m_duplicate_composed_op_path", manifest=base_m, registry=r)

# (n) invalid HTTP method
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-04":
        c["api_contract"] = "FROBNICATE /api/weaver/v1/sense"
write("fixture_n_invalid_http_method", manifest=m, registry=base_r)

# (o) valid method incompatible with referenced operation
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-04":
        c["api_contract"] = "DELETE /api/weaver/v1/sense"
write("fixture_o_valid_method_incompatible", manifest=m, registry=base_r)

# (p) invented endpoint on an UNMAPPED component
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-02":
        c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
write("fixture_p_invented_endpoint_unmapped", manifest=m, registry=base_r)

# (s) missing contract-required authority gate (GP-01 → R3 requires G3,G4,G5)
m = manifest(components=[component(c["cid"]) for c in base_m["components"]])
for c in m["components"]:
    if c["cid"] == "GP-01":
        c["authority_gates"] = []
write("fixture_s_missing_authority_gate", manifest=m, registry=base_r)

# (t) registry/Markdown divergence: R1 path changed in registry only
r = registry(contracts=[{**c, "canonical_path": "/api/weaver/v1/boot"}
                        if c["contract_id"] == "R1" else c
                        for c in base_r["contracts"]])
write("fixture_t_registry_markdown_divergence",
      manifest=base_m, registry=r,
      markdown=Path(HERE.parent / "API_CONTRACTS.md").read_text(encoding="utf-8"))

print("all fixtures generated")
