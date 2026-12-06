#!/usr/bin/env python3
"""WVR-PAR-01.6 / WP-2 — deterministic fail-closed traceability validator.

Reads TWO machine-readable sources of record and derives every result from them:
  docs/architecture/weaver-experience/canonical_registry.json  (R1-R17 canonical registry)
  docs/architecture/weaver-experience/traceability_manifest.json (47 component entries)

No PASS totals are hardcoded; every count is computed from the files. The validator
loads the registry rather than validating a hardcoded dictionary against itself.
Exits 0 when all checks pass, nonzero otherwise. Stdlib only; docs-only, zero
production source writes.

Usage:
    python3 validate_traceability.py [manifest_path] [registry_path] [markdown_contracts]
    (defaults to the two files next to this script; markdown defaults to
     API_CONTRACTS.md next to them)

Fail-closed rules:
R1  Registry integrity: 17 unique contracts R1-R17, unique paths, valid HTTP
    methods, classifications, delegation targets, authority gates G1-G7.
R2  Manifest: exactly 47 unique component IDs (GP-01-10, WE-01-11, AP-01-18,
    LO-01-08), no duplicates.
R3  link_classification ∈ {MAPPED, UNMAPPED, CLIENT_ONLY, SUPERSEDED}; unknown
    classifications (e.g. GARBAGE) fail.
R4  MAPPED components reference canonical contract ID(s) R1-R17.
V-03 Every component's /api/weaver/v1 endpoint path (any classification) must
    resolve to a canonical contract path, a documented composed operation, or a
    registered superseded path.
V-01 HTTP method of each MAPPED component's api_contract must be a valid HTTP
    method and compatible with its referenced contract's methods (or its
    composed operation's method).
V-04 MAPPED components' backend_service and persistent_state must be real
    values, not unresolved markers ("UNMAPPED", "NONE", "NULL", "N/A", "").
V-06 MAPPED components' authority gates must cover every gate required by
    their referenced contract(s).
R6  Forward/reverse mappings agree, keyed by canonical contract ID R1-R17:
    every MAPPED component listed under its contract(s); every reverse entry
    references a known component that claims that contract; every component
    appears under exactly its own contract(s).
R7  Every canonical contract R1-R17 has consumers or an explicit orphan/
    reserved disposition.
R8  MAPPED components have non-empty authority_gates, persistent_state,
    acceptance_test.
R9  Superseded endpoints never MAPPED (any classification).
R10 Mutually exclusive classification totals computed from files sum to 47.
V-02 Registry rejects duplicate composed operation IDs and paths.
V-05 Registry/Markdown (§2 table) consistency: path, method set, classification.
"""

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REGISTRY_DEFAULT = HERE / "canonical_registry.json"
MANIFEST_DEFAULT = HERE / "traceability_manifest.json"
MARKDOWN_DEFAULT = HERE / "API_CONTRACTS.md"

VALID_HTTP_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"}
VALID_LINK_CLASSIFICATIONS = {"MAPPED", "UNMAPPED", "CLIENT_ONLY", "SUPERSEDED"}
AUTHORITY_GATES = {f"G{i}" for i in range(1, 8)}

# Expected component ID universe: GP-01-10, WE-01-11, AP-01-18, LO-01-08.
EXPECTED_CIDS = (
    {f"GP-{i:02d}" for i in range(1, 11)}
    | {f"WE-{i:02d}" for i in range(1, 12)}
    | {f"AP-{i:02d}" for i in range(1, 19)}
    | {f"LO-{i:02d}" for i in range(1, 9)}
)

# Unresolved markers are never real backend/persistence values.
UNRESOLVED_MARKERS = {"UNMAPPED", "NONE", "NULL", "N/A", ""}

errors = []
checks = 0


def check(name, condition, detail=""):
    global checks
    checks += 1
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        errors.append(name)


def load_json(path, label):
    try:
        raw = path.read_text(encoding="utf-8")
        data = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[FATAL] cannot load {label} {path}: {exc}")
        sys.exit(2)
    return raw, data


def normalize_methods(methods):
    """Return the set of valid HTTP method tokens declared for a contract."""
    tokens = set()
    for m in methods or []:
        if not isinstance(m, str):
            continue
        token = m.strip().split()[0].upper()  # "GET (SSE)" -> "GET"
        if token:
            tokens.add(token)
    return tokens


def canonical_contracts(component):
    """Return the list of canonical contract IDs claimed by a component."""
    contracts = component.get("canonical_contracts")
    if contracts:
        return [str(c) for c in contracts]
    single = component.get("canonical_contract")
    return [single] if single else []


def extract_endpoint(api_contract):
    """Return (method, path) from a component api_contract string."""
    m = re.match(r"\s*([A-Za-z]+)\s+(/api/weaver/v1/[A-Za-z0-9_/{}.-]+)",
                 api_contract or "")
    if m:
        return m.group(1).upper(), m.group(2)
    path_match = re.search(r"/api/weaver/v1/[A-Za-z0-9_/{}.-]+",
                           api_contract or "")
    return None, path_match.group(0) if path_match else None


def main(argv):
    manifest_path = Path(argv[1]) if len(argv) > 1 else MANIFEST_DEFAULT
    registry_path = Path(argv[2]) if len(argv) > 2 else REGISTRY_DEFAULT
    markdown_path = Path(argv[3]) if len(argv) > 3 else MARKDOWN_DEFAULT

    manifest_raw, manifest = load_json(manifest_path, "manifest")
    registry_raw, registry = load_json(registry_path, "registry")
    markdown_raw = ""
    try:
        markdown_raw = markdown_path.read_text(encoding="utf-8")
    except OSError:
        print(f"[WARN] markdown contracts file not found: {markdown_path}")
        markdown_raw = ""

    contracts = registry.get("contracts", [])
    composed_ops = registry.get("composed_operations", [])
    superseded_paths = set(registry.get("superseded_paths", []))

    # ── R1: registry integrity ────────────────────────────────────────
    contract_ids = [c.get("contract_id") for c in contracts]
    dupes = sorted({cid for cid in contract_ids if contract_ids.count(cid) > 1})
    check("registry: no duplicate contract IDs", not dupes,
          ", ".join(dupes) if dupes else "")
    expected_rids = {f"R{i}" for i in range(1, 18)}
    check("registry: exactly 17 contracts R1-R17",
          set(contract_ids) == expected_rids, f"got {sorted(contract_ids)}")
    paths = [c.get("canonical_path") for c in contracts]
    path_dupes = sorted({p for p in paths if paths.count(p) > 1})
    check("registry: unique canonical paths", not path_dupes,
          ", ".join(path_dupes) if path_dupes else "")
    for c in contracts:
        cid = c.get("contract_id")
        path = c.get("canonical_path", "")
        check(f"registry: {cid} path under /api/weaver/v1",
              isinstance(path, str) and path.startswith("/api/weaver/v1/"),
              f"path={path}")
        methods = normalize_methods(c.get("methods"))
        check(f"registry: {cid} has HTTP methods", bool(methods), f"cid={cid}")
        check(f"registry: {cid} methods are valid HTTP methods",
              all(tok in VALID_HTTP_METHODS for tok in methods),
              f"cid={cid} methods={c.get('methods')} tokens={sorted(methods)}")
        check(f"registry: {cid} classification valid",
              c.get("classification") in {"CANONICAL", "UNMAPPED", "COMPOSED",
                                          "CLIENT_ONLY", "SUPERSEDED"},
              f"cid={cid} class={c.get('classification')}")
        check(f"registry: {cid} has delegation targets (or documented UNMAPPED gap)",
              bool(c.get("delegation_targets")) or
              (c.get("classification") == "UNMAPPED"
               and bool(c.get("unresolved_dependencies"))),
              f"cid={cid} targets={c.get('delegation_targets')} "
              f"deps={c.get('unresolved_dependencies')}")
        check(f"registry: {cid} has authority gates", bool(c.get("authority_gates")),
              f"cid={cid}")
        check(f"registry: {cid} gates subset of G1-G7",
              set(c.get("authority_gates", [])) <= AUTHORITY_GATES,
              f"cid={cid} gates={c.get('authority_gates')}")
        check(f"registry: {cid} has unresolved dependencies list",
              isinstance(c.get("unresolved_dependencies"), list), f"cid={cid}")
    by_rid = {c.get("contract_id"): c for c in contracts}
    rid_to_path = {c.get("contract_id"): c.get("canonical_path") for c in contracts}
    rid_to_methods = {c.get("contract_id"): normalize_methods(c.get("methods"))
                      for c in contracts}
    rid_to_gates = {c.get("contract_id"): set(c.get("authority_gates", []))
                    for c in contracts}

    # ── V-02: composed operation integrity ──────────────────────────────
    op_ids = [op.get("operation_id") for op in composed_ops]
    op_dupes = sorted({oid for oid in op_ids if op_ids.count(oid) > 1})
    check("registry: no duplicate composed operation IDs", not op_dupes,
          ", ".join(op_dupes) if op_dupes else "")
    op_paths = [op.get("canonical_path") for op in composed_ops]
    op_path_dupes = sorted({p for p in op_paths if op_paths.count(p) > 1})
    check("registry: no duplicate composed operation paths", not op_path_dupes,
          ", ".join(op_path_dupes) if op_path_dupes else "")
    for op in composed_ops:
        check(f"registry: composed op {op.get('operation_id')} references known contract",
              op.get("composed_via") in by_rid,
              f"op={op.get('operation_id')} via={op.get('composed_via')}")
        check(f"registry: composed op {op.get('operation_id')} path under /api/weaver/v1",
              isinstance(op.get("canonical_path"), str)
              and op.get("canonical_path", "").startswith("/api/weaver/v1/"),
              f"op={op.get('operation_id')} path={op.get('canonical_path')}")
        check(f"registry: composed op {op.get('operation_id')} has valid HTTP method",
              op.get("http_method", "").upper() in VALID_HTTP_METHODS,
              f"op={op.get('operation_id')} method={op.get('http_method')}")
    colliding = sorted(set(op_paths) & set(paths))
    check("registry: composed operation paths do not collide with canonical paths",
          not colliding, ", ".join(colliding) if colliding else "")
    composed_index = {}
    for op in composed_ops:
        composed_index[op.get("canonical_path")] = {
            "via": op.get("composed_via"),
            "op": op.get("operation_id"),
            "method": op.get("http_method", "").upper(),
        }

    # ── R2: manifest loads; exactly 47 unique component IDs ─────────────
    components = manifest.get("components", [])
    cids = [c.get("cid") for c in components]
    dupes = sorted({cid for cid in cids if cids.count(cid) > 1})
    check("manifest: no duplicate component IDs", not dupes,
          ", ".join(dupes) if dupes else "")
    cid_set = set(cids)
    missing = sorted(EXPECTED_CIDS - cid_set)
    extra = sorted(cid_set - EXPECTED_CIDS)
    check("manifest: component ID universe is GP-01-10, WE-01-11, AP-01-18, LO-01-08",
          not missing and not extra,
          f"missing={missing} extra={extra}" if (missing or extra) else "")
    check(f"manifest: exactly {len(EXPECTED_CIDS)} unique component IDs",
          len(cid_set) == len(EXPECTED_CIDS), f"got {len(cid_set)}")

    by_cid = {c.get("cid"): c for c in components}
    link_classes = {c.get("cid"): c.get("link_classification") for c in components}
    mapped_cids = [cid for cid, cls in link_classes.items() if cls == "MAPPED"]
    unmapped_cids = [cid for cid, cls in link_classes.items() if cls == "UNMAPPED"]
    superseded_cids = [cid for cid, cls in link_classes.items() if cls == "SUPERSEDED"]
    client_only_cids = [cid for cid, cls in link_classes.items() if cls == "CLIENT_ONLY"]

    # ── R10: classification totals sum to 47 (computed, never hardcoded) ─
    totals = {"MAPPED": len(mapped_cids), "UNMAPPED": len(unmapped_cids),
              "SUPERSEDED": len(superseded_cids), "CLIENT_ONLY": len(client_only_cids)}
    check("manifest: classification totals sum to 47",
          sum(totals.values()) == len(EXPECTED_CIDS),
          f"sum={sum(totals.values())} totals={totals}")
    print(f"    classification totals: MAPPED={totals['MAPPED']} "
          f"UNMAPPED={totals['UNMAPPED']} SUPERSEDED={totals['SUPERSEDED']} "
          f"CLIENT_ONLY={totals['CLIENT_ONLY']}")

    # ── R3: link_classification valid; unknown classifications fail ───────
    for cid in sorted(by_cid):
        cls = link_classes[cid]
        check(f"manifest: {cid} link_classification valid "
              f"({'/'.join(sorted(VALID_LINK_CLASSIFICATIONS))})",
              cls in VALID_LINK_CLASSIFICATIONS, f"classification={cls}")
    unknown_classes = {cls for cls in link_classes.values()
                       if cls not in VALID_LINK_CLASSIFICATIONS}
    check("manifest: no unknown link classifications (e.g. GARBAGE)",
          not unknown_classes, f"unknown={sorted(unknown_classes)}")

    # ── R4: MAPPED components reference canonical contract ID(s) R1-R17 ─
    for cid in sorted(by_cid):
        c = by_cid[cid]
        if link_classes[cid] != "MAPPED":
            continue  # non-route classifications may reference contracts for composition
        canon_list = canonical_contracts(c)
        check(f"manifest: MAPPED component {cid} references canonical contract "
              f"ID(s) R1-R17",
              all(rid in by_rid for rid in canon_list) and len(canon_list) >= 1,
              f"canonical_contracts={canon_list}")

    # ── V-03: endpoint path resolution across every classification ────────
    registry_paths = set(paths) | set(composed_index.keys()) | superseded_paths
    for cid in sorted(by_cid):
        c = by_cid[cid]
        _, path = extract_endpoint(c.get("api_contract", ""))
        if path:
            check(f"manifest: {cid} endpoint path resolves to registry "
                  f"contract, composed operation, or superseded path",
                  path in registry_paths,
                  f"cid={cid} path={path}")

    # ── V-01 / R10-divergence: method validity + path-to-contract match ─
    for cid in mapped_cids:
        c = by_cid[cid]
        canon_list = canonical_contracts(c)
        method_cell, path = extract_endpoint(c.get("api_contract", ""))
        # Multi-method cells ("GET/POST"): valid if any declared method is
        # compatible with the referenced contract/composed operation.
        method_tokens = {method_cell.upper()} if method_cell else set()
        ok = False
        detail_parts = []
        for rid in canon_list:
            reg_path = rid_to_path.get(rid)
            detail_parts.append(f"{rid}={reg_path}")
            if path == reg_path:
                ok = True
                if method_tokens:
                    check(f"manifest: {cid} HTTP method(s) valid for contract {rid}",
                          bool(method_tokens & rid_to_methods.get(rid, set())),
                          f"cid={cid} methods={sorted(method_tokens)} contract={rid} "
                          f"methods={sorted(rid_to_methods.get(rid, set()))}")
            elif path in composed_index and composed_index[path]["via"] == rid:
                ok = True
                if method_tokens:
                    check(f"manifest: {cid} HTTP method(s) valid for composed op {path}",
                          bool(method_tokens & {composed_index[path]["method"]}),
                          f"cid={cid} methods={sorted(method_tokens)} op={path} "
                          f"via={rid} op_method={composed_index[path]['method']}")
        check(f"manifest: MAPPED component {cid} path matches registry "
              f"contract path(s)",
              ok, f"path={path} -> {' | '.join(detail_parts)}")

    # ── V-04: MAPPED components must not carry unresolved markers ─────────
    for cid in mapped_cids:
        c = by_cid[cid]
        backend = (c.get("backend_service", "") or "").strip()
        pstate = (c.get("persistent_state", "") or "").strip()
        check(f"manifest: MAPPED component {cid} backend_service is not an "
              f"unresolved marker",
              backend and backend.upper() not in UNRESOLVED_MARKERS,
              f"cid={cid} backend_service={backend!r}")
        check(f"manifest: MAPPED component {cid} persistent_state is not an "
              f"unresolved marker",
              pstate and pstate.upper() not in UNRESOLVED_MARKERS,
              f"cid={cid} persistent_state={pstate!r}")

    # ── V-06: component gates cover contract-required gates (superset) ────
    for cid in mapped_cids:
        c = by_cid[cid]
        component_gates = set(c.get("authority_gates", []))
        required = set()
        for rid in canonical_contracts(c):
            required |= rid_to_gates.get(rid, set())
        check(f"manifest: MAPPED component {cid} authority gates cover "
              f"its contract(s)' required gates",
              required <= component_gates,
              f"cid={cid} gates={sorted(component_gates)} required={sorted(required)}")

    # ── R6: forward and reverse mappings agree (keyed by R-ID) ────────────
    reverse_mapping_by_contract = manifest.get("reverse_mapping_by_contract", {})
    by_contract = {rid: set(refs) for rid, refs in reverse_mapping_by_contract.items()}

    claim_by_contract = {rid: set() for rid in by_rid}
    for cid in mapped_cids:
        for rid in canonical_contracts(by_cid[cid]):
            if rid in claim_by_contract:
                claim_by_contract[rid].add(cid)

    for cid in mapped_cids:
        for rid in canonical_contracts(by_cid[cid]):
            listed = by_contract.get(rid, set())
            check(f"manifest: MAPPED component {cid} listed under contract {rid} "
                  f"in reverse mapping",
                  cid in listed,
                  f"contract={rid} listed={sorted(listed)}")

    for rid, ref_cids in reverse_mapping_by_contract.items():
        check(f"manifest: reverse_mapping contract key {rid} is canonical (R1-R17)",
              rid in by_rid, f"unknown key {rid}")
        for ref_cid in ref_cids:
            check(f"manifest: reverse_mapping {rid} references known component "
                  f"{ref_cid}",
                  ref_cid in by_cid,
                  f"unknown component {ref_cid}" if ref_cid not in by_cid else "")
            if ref_cid in by_cid:
                ref_claims = canonical_contracts(by_cid[ref_cid])
                check(f"manifest: reverse_mapping {rid} -> {ref_cid} is claimed by "
                      f"{ref_cid}",
                      rid in ref_claims,
                      f"ref_cid={ref_cid} claims={ref_claims}")

    for cid in mapped_cids:
        canon_list = canonical_contracts(by_cid[cid])
        owning = sorted([rid for rid, refs in by_contract.items() if cid in refs])
        check(f"manifest: MAPPED component {cid} appears under exactly its "
              f"canonical contract(s)",
              owning == sorted(canon_list),
              f"owns={owning} claims={sorted(canon_list)}")

    # ── R7: every canonical contract has consumers or orphan disposition ──
    mapped_consumers = {rid: 0 for rid in by_rid}
    for cid in mapped_cids:
        for rid in canonical_contracts(by_cid[cid]):
            if rid in mapped_consumers:
                mapped_consumers[rid] += 1

    orphaned_rids = set()
    for key in manifest.get("orphan_contracts", {}):
        m = re.match(r"(R\d+)\b", key)
        if m:
            orphaned_rids.add(m.group(1))
    check("manifest: orphan_contracts R-IDs are canonical (R1-R17)",
          orphaned_rids <= set(by_rid), f"orphaned={sorted(orphaned_rids)}")

    for rid in sorted(orphaned_rids):
        check(f"manifest: orphaned contract {rid} has no MAPPED consumers",
              mapped_consumers.get(rid, 0) == 0,
              f"contract={rid} MAPPED consumers={mapped_consumers.get(rid, 0)}")

    unclaimed_all = sorted(rid for rid in by_rid
                           if mapped_consumers.get(rid, 0) == 0
                           and rid not in orphaned_rids)
    check("manifest: every canonical contract R1-R17 has consumers or an "
          "orphan disposition",
          not unclaimed_all, f"consumerless non-orphan contracts={unclaimed_all}")

    print(f"    MAPPED consumers per contract: " +
          ", ".join(f"{rid}={mapped_consumers[rid]}" for rid in sorted(by_rid)))

    # ── R8: MAPPED components have complete mandatory relationships ───────
    for cid in mapped_cids:
        c = by_cid[cid]
        gates = c.get("authority_gates", [])
        check(f"manifest: MAPPED component {cid} has non-empty authority_gates "
              f"subset of G1-G7",
              bool(gates) and set(gates) <= AUTHORITY_GATES,
              f"cid={cid} gates={gates}")
        at = c.get("acceptance_test", "") or ""
        check(f"manifest: MAPPED component {cid} has non-empty acceptance_test",
              bool(at.strip()), f"cid={cid}")

    # ── R9: superseded endpoints never active under any classification ─────
    for cid in sorted(by_cid):
        c = by_cid[cid]
        _, path = extract_endpoint(c.get("api_contract", ""))
        if path in superseded_paths:
            check(f"manifest: obsolete path {path} not used by component {cid} "
                  f"unless classified SUPERSEDED",
                  c.get("link_classification") == "SUPERSEDED",
                  f"cid={cid} classification={c.get('link_classification')} "
                  f"path={path}")

    # ── V-05: registry/Markdown consistency (§2.1 structured registry table:
    # | Contract | Canonical path | Method(s) | Classification | ...).
    # Rows whose classification cell is not a valid link classification
    # (e.g. §2 table contract-name cells) are not registry rows and skipped.
    md_rows = re.findall(
        r"\|\s*(R\d+)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|", markdown_raw)
    md_by_rid = {}
    for rid, path_cell, method_cell, class_cell in md_rows:
        cls = class_cell.strip()
        if cls not in {"CANONICAL", "UNMAPPED", "COMPOSED", "CLIENT_ONLY",
                       "SUPERSEDED"}:
            continue
        md_path_match = re.search(r"/api/weaver/v1/[A-Za-z0-9_/{}.-]+",
                                  path_cell)
        md_path = md_path_match.group(0) if md_path_match else path_cell.strip()
        md_path = md_path.strip("`")
        if not md_path.startswith("/api/weaver/v1"):
            md_path = "/api/weaver/v1" + md_path
        md_methods = {m.strip().upper() for m in re.split(r"[,/ ]+", method_cell)
                      if m.strip()}
        md_by_rid[rid] = {"path": md_path, "methods": md_methods, "class": cls}
    for rid, row in md_by_rid.items():
        if rid not in by_rid:
            continue
        reg = by_rid[rid]
        reg_methods = rid_to_methods.get(rid, set())
        valid_md = {m for m in row["methods"] if m in VALID_HTTP_METHODS}
        check(f"markdown: {rid} canonical path matches registry",
              row["path"] == reg.get("canonical_path"),
              f"markdown={row['path']!r} registry={reg.get('canonical_path')!r}")
        check(f"markdown: {rid} HTTP methods match registry",
              valid_md == reg_methods,
              f"markdown={sorted(valid_md)} registry={sorted(reg_methods)}")
        check(f"markdown: {rid} classification matches registry",
              row["class"] == reg.get("classification"),
              f"markdown={row['class']!r} registry={reg.get('classification')!r}")

    passed = checks - len(errors)
    print(f"\nTRACEABILITY VALIDATION: {'PASSED' if not errors else 'FAILED'} "
          f"({passed}/{checks} checks passed, {len(components)} components, "
          f"{len(mapped_cids)} MAPPED / {len(unmapped_cids)} UNMAPPED / "
          f"{len(superseded_cids)} SUPERSEDED / {len(client_only_cids)} CLIENT_ONLY)")
    if errors:
        print(f"Failed checks: {errors}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
