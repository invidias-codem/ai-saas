#!/usr/bin/env python3
"""WVR-PAR-01.5 / WP-3 — deterministic negative-fixture generator.

Produces invalid traceability manifests under fixtures/invalid/ from the valid
manifest next to this script. Each fixture exercises one fail-closed rule of
validate_traceability.py and must exit nonzero. The valid manifest exits zero.

Run from the repository root:
    python3 docs/architecture/weaver-experience/fixtures/generate_fixtures.py
"""

import copy
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
VALID = HERE.parent / "traceability_manifest.json"
OUT = HERE / "invalid"
OUT.mkdir(parents=True, exist_ok=True)

base = json.loads(VALID.read_text(encoding="utf-8"))
by_cid = {c["cid"]: c for c in base["components"]}


def component(cid, **overrides):
    c = copy.deepcopy(by_cid[cid])
    c.update(overrides)
    return c


def write(name, mutate):
    m = copy.deepcopy(base)
    mutate(m)
    (OUT / f"{name}.json").write_text(json.dumps(m, indent=2), encoding="utf-8")
    print(f"wrote {OUT / (name + '.json')}")


# (a) original: duplicate component IDs
def f_duplicate(m):
    m["components"].append(copy.deepcopy(by_cid["GP-01"]))


write("fixture_a_duplicate_ids", f_duplicate)


# (b) original: invented endpoint
def f_invented_endpoint(m):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "MAPPED"
            c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
            c["canonical_contracts"] = ["R9"]
            c["canonical_contract"] = "R9"


write("fixture_b_invented_endpoint", f_invented_endpoint)


# (c) original: missing reverse mapping
def f_missing_reverse(m):
    m["reverse_mapping_by_contract"]["R8"] = ["AP-14"]


write("fixture_c_missing_reverse_mapping", f_missing_reverse)


# (d) original: stale /tasks/adapter path present (classification UNMAPPED)
def f_stale_adapter(m):
    for c in m["components"]:
        if c["cid"] == "AP-10":
            c["api_contract"] = "POST /api/weaver/v1/tasks/adapter"
            c["canonical_contracts"] = []
            c["canonical_contract"] = None


write("fixture_d_stale_tasks_adapter", f_stale_adapter)


# (e) new: invented endpoint retaining a valid canonical R-ID (registry/document divergence)
def f_invented_with_rid(m):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "MAPPED"
            c["api_contract"] = "POST /api/weaver/v1/invented-endpoint"
            c["canonical_contracts"] = ["R3"]
            c["canonical_contract"] = "R3"


write("fixture_e_invented_endpoint_valid_rid", f_invented_with_rid)


# (f) new: missing R1 orphan declaration and reverse mapping
def f_missing_r1_orphan(m):
    m["reverse_mapping_by_contract"].pop("R1", None)
    m["orphan_contracts"].pop("R1 /bootstrap", None)


write("fixture_f_missing_r1_orphan", f_missing_r1_orphan)


# (g) new: unmapped component added to an unrelated contract
def f_unmapped_on_contract(m):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "MAPPED"
            c["canonical_contracts"] = ["R9"]
            c["canonical_contract"] = "R9"
            c["api_contract"] = "GET /api/weaver/v1/pulse"


write("fixture_g_unmapped_on_unrelated_contract", f_unmapped_on_contract)


# (h) new: unknown classification GARBAGE
def f_garbage_classification(m):
    for c in m["components"]:
        if c["cid"] == "GP-02":
            c["link_classification"] = "GARBAGE"


write("fixture_h_garbage_classification", f_garbage_classification)


# (i) new: superseded /files endpoint relabelled MAPPED
def f_files_mapped(m):
    for c in m["components"]:
        if c["cid"] == "AP-05":
            c["link_classification"] = "MAPPED"


write("fixture_i_files_relabelled_mapped", f_files_mapped)


# (j) new: obsolete /tasks/adapter restored while AP-10 remains UNMAPPED
def f_adapter_restored_unmapped(m):
    for c in m["components"]:
        if c["cid"] == "AP-10":
            c["api_contract"] = "POST /api/weaver/v1/tasks/adapter"
            c["canonical_contracts"] = []
            c["canonical_contract"] = None


write("fixture_j_tasks_adapter_restored", f_adapter_restored_unmapped)


# (k) new: MAPPED component with missing backend, persistent state and authority gates
def f_mapped_missing_mandatory(m):
    for c in m["components"]:
        if c["cid"] == "GP-04":
            c["backend_service"] = ""
            c["authority_gates"] = []
            c["persistent_state"] = ""
            c["acceptance_test"] = ""


write("fixture_k_mapped_missing_mandatory", f_mapped_missing_mandatory)

print("all fixtures generated")
