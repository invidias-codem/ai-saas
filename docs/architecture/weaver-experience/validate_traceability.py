#!/usr/bin/env python3
"""WVR-PAR-01.7 / WP-2 — deterministic fail-closed traceability validator.

Reads THREE machine-readable sources of record and derives every result from them:
  docs/architecture/weaver-experience/canonical_registry.json  (R1-R17 canonical registry)
  docs/architecture/weaver-experience/traceability_manifest.json (47 component entries)
  docs/architecture/weaver-experience/API_CONTRACTS.md         (Markdown registry §2 / §2.1)

No PASS totals are hardcoded; every count is computed from the files. The validator
loads the registry rather than validating a hardcoded dictionary against itself.
Exits 0 when all checks pass, nonzero otherwise. Stdlib only; docs-only, zero
production source writes.

Usage:
    python3 validate_traceability.py [manifest_path] [registry_path] [markdown_contracts]
    (defaults to the two files next to this script; markdown defaults to
     API_CONTRACTS.md next to them)

Predicate ID scheme: <rule>.<nn> where rule is R1-R10 or V-01..V-10. Every check
carries a stable predicate ID so regression fixtures can assert the intended
failed predicate, not merely a nonzero exit code.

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
R9  Superseded endpoints never active under any classification
    (SUPERSEDED-only exemption).
R10 Mutually exclusive classification totals computed from files sum to 47.
V-02 Registry rejects duplicate composed operation IDs and paths.
V-05 Registry/Markdown (§2.1) consistency: path, method set, classification.
V-07 Markdown evidence is required: missing or empty Markdown file fails
    validation; the Markdown §2.1 registry must declare exactly R1-R17 records
    (no missing, no duplicate, no empty record).
V-08 Every declared HTTP method is parsed; all declared methods must be valid
    and compatible. Malformed or unparseable method declarations fail.
V-10 Component-map relationships reconcile against the manifest:
    every COMPONENT_BACKEND_MAP.md row carrying an /api/weaver/v1 path must
    reference a canonical contract path, composed operation, or superseded path
    consistent with the manifest classification.
"""

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REGISTRY_DEFAULT = HERE / "canonical_registry.json"
MANIFEST_DEFAULT = HERE / "traceability_manifest.json"
MARKDOWN_DEFAULT = HERE / "API_CONTRACTS.md"
COMPONENT_MAP_DEFAULT = HERE / "COMPONENT_BACKEND_MAP.md"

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


def check(predicate_id, name, condition, detail=""):
    global checks
    checks += 1
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {predicate_id} {name}" +
          (f" — {detail}" if detail else ""))
    if not condition:
        errors.append(predicate_id)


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


def parse_method_cell(method_cell):
    """Parse a Markdown method cell into valid method tokens.

    Parenthetical qualifiers (e.g. "GET (SSE)") are stripped before tokenizing
    so they are not mistaken for method tokens. Every remaining non-empty token
    must be a valid HTTP method; malformed or unparseable declarations fail.
    Returns (tokens, malformed).
    """
    cleaned = re.sub(r"\([^)]*\)", "", method_cell or "")
    tokens = set()
    malformed = False
    for raw in re.split(r"[,/ ]+", cleaned):
        token = raw.strip().upper()
        if not token:
            continue
        if token in VALID_HTTP_METHODS:
            tokens.add(token)
        else:
            malformed = True
    return tokens, malformed


def canonical_contracts(component):
    """Return the list of canonical contract IDs claimed by a component."""
    contracts = component.get("canonical_contracts")
    if contracts:
        return [str(c) for c in contracts]
    single = component.get("canonical_contract")
    return [single] if single else []


def extract_endpoint(api_contract):
    """Return (methods, path) from a component api_contract string.

    methods is a set of valid HTTP method tokens; path is the
    /api/weaver/v1/... path, or None if none present.
    """
    methods = set()
    m = re.match(r"\s*([A-Za-z/]+)\s+(/api/weaver/v1/[A-Za-z0-9_/{}.-]+)",
                 api_contract or "")
    if m:
        method_cell = m.group(1)
        tokens, _ = parse_method_cell(method_cell)
        methods = tokens
        return methods, m.group(2)
    path_match = re.search(r"/api/weaver/v1/[A-Za-z0-9_/{}.-]+",
                           api_contract or "")
    return methods, path_match.group(0) if path_match else None


def main(argv):
    manifest_path = Path(argv[1]) if len(argv) > 1 else MANIFEST_DEFAULT
    registry_path = Path(argv[2]) if len(argv) > 2 else REGISTRY_DEFAULT
    markdown_path = Path(argv[3]) if len(argv) > 3 else MARKDOWN_DEFAULT
    component_map_path = Path(argv[4]) if len(argv) > 4 else COMPONENT_MAP_DEFAULT

    manifest_raw, manifest = load_json(manifest_path, "manifest")
    registry_raw, registry = load_json(registry_path, "registry")

    # ── V-07: Markdown evidence required ─────────────────────────────────
    try:
        markdown_raw = markdown_path.read_text(encoding="utf-8")
    except OSError:
        print(f"[FATAL] markdown contracts file not found: {markdown_path}")
        sys.exit(2)
    if not markdown_raw.strip():
        print(f"[FATAL] markdown contracts file is empty: {markdown_path}")
        sys.exit(2)

    try:
        component_map_raw = component_map_path.read_text(encoding="utf-8")
    except OSError:
        print(f"[FATAL] component map file not found: {component_map_path}")
        sys.exit(2)
    if not component_map_raw.strip():
        print(f"[FATAL] component map file is empty: {component_map_path}")
        sys.exit(2)

    contracts = registry.get("contracts", [])
    composed_ops = registry.get("composed_operations", [])
    superseded_paths = set(registry.get("superseded_paths", []))

    # ── R1: registry integrity ────────────────────────────────────────
    contract_ids = [c.get("contract_id") for c in contracts]
    dupes = sorted({cid for cid in contract_ids if contract_ids.count(cid) > 1})
    check("R1.01", "registry: no duplicate contract IDs", not dupes,
          ", ".join(dupes) if dupes else "")
    expected_rids = {f"R{i}" for i in range(1, 18)}
    check("R1.02", "registry: exactly 17 contracts R1-R17",
          set(contract_ids) == expected_rids, f"got {sorted(contract_ids)}")
    paths = [c.get("canonical_path") for c in contracts]
    path_dupes = sorted({p for p in paths if paths.count(p) > 1})
    check("R1.03", "registry: unique canonical paths", not path_dupes,
          ", ".join(path_dupes) if path_dupes else "")
    for c in contracts:
        cid = c.get("contract_id")
        path = c.get("canonical_path", "")
        check(f"R1.04", f"registry: {cid} path under /api/weaver/v1",
              isinstance(path, str) and path.startswith("/api/weaver/v1/"),
              f"path={path}")
        methods = normalize_methods(c.get("methods"))
        check(f"R1.05", f"registry: {cid} has HTTP methods", bool(methods),
              f"cid={cid}")
        check(f"R1.06", f"registry: {cid} methods are valid HTTP methods",
              all(tok in VALID_HTTP_METHODS for tok in methods),
              f"cid={cid} methods={c.get('methods')} tokens={sorted(methods)}")
        check(f"R1.07", f"registry: {cid} classification valid",
              c.get("classification") in {"CANONICAL", "UNMAPPED", "COMPOSED",
                                          "CLIENT_ONLY", "SUPERSEDED"},
              f"cid={cid} class={c.get('classification')}")
        check(f"R1.08", f"registry: {cid} has delegation targets (or "
              f"documented UNMAPPED gap)",
              bool(c.get("delegation_targets")) or
              (c.get("classification") == "UNMAPPED"
               and bool(c.get("unresolved_dependencies"))),
              f"cid={cid} targets={c.get('delegation_targets')} "
              f"deps={c.get('unresolved_dependencies')}")
        check(f"R1.09", f"registry: {cid} has authority gates",
              bool(c.get("authority_gates")), f"cid={cid}")
        check(f"R1.10", f"registry: {cid} gates subset of G1-G7",
              set(c.get("authority_gates", [])) <= AUTHORITY_GATES,
              f"cid={cid} gates={c.get('authority_gates')}")
        check(f"R1.11", f"registry: {cid} has unresolved dependencies list",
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
    check("V-02.01", "registry: no duplicate composed operation IDs", not op_dupes,
          ", ".join(op_dupes) if op_dupes else "")
    op_paths = [op.get("canonical_path") for op in composed_ops]
    op_path_dupes = sorted({p for p in op_paths if op_paths.count(p) > 1})
    check("V-02.02", "registry: no duplicate composed operation paths",
          not op_path_dupes,
          ", ".join(op_path_dupes) if op_path_dupes else "")
    for op in composed_ops:
        check(f"V-02.03", f"registry: composed op {op.get('operation_id')} "
              f"references known contract",
              op.get("composed_via") in by_rid,
              f"op={op.get('operation_id')} via={op.get('composed_via')}")
        check(f"V-02.04", f"registry: composed op {op.get('operation_id')} "
              f"path under /api/weaver/v1",
              isinstance(op.get("canonical_path"), str)
              and op.get("canonical_path", "").startswith("/api/weaver/v1/"),
              f"op={op.get('operation_id')} path={op.get('canonical_path')}")
        check(f"V-02.05", f"registry: composed op {op.get('operation_id')} "
              f"has valid HTTP method",
              op.get("http_method", "").upper() in VALID_HTTP_METHODS,
              f"op={op.get('operation_id')} method={op.get('http_method')}")
    colliding = sorted(set(op_paths) & set(paths))
    check("V-02.06", "registry: composed operation paths do not collide "
          "with canonical paths",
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
    check("R2.01", "manifest: no duplicate component IDs", not dupes,
          ", ".join(dupes) if dupes else "")
    cid_set = set(cids)
    missing = sorted(EXPECTED_CIDS - cid_set)
    extra = sorted(cid_set - EXPECTED_CIDS)
    check("R2.02", "manifest: component ID universe is GP-01-10, WE-01-11, "
          "AP-01-18, LO-01-08",
          not missing and not extra,
          f"missing={missing} extra={extra}" if (missing or extra) else "")
    check(f"R2.03", f"manifest: exactly {len(EXPECTED_CIDS)} unique component IDs",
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
    check("R10.01", "manifest: classification totals sum to 47",
          sum(totals.values()) == len(EXPECTED_CIDS),
          f"sum={sum(totals.values())} totals={totals}")
    print(f"    classification totals: MAPPED={totals['MAPPED']} "
          f"UNMAPPED={totals['UNMAPPED']} SUPERSEDED={totals['SUPERSEDED']} "
          f"CLIENT_ONLY={totals['CLIENT_ONLY']}")

    # ── R3: link_classification valid; unknown classifications fail ───────
    for cid in sorted(by_cid):
        cls = link_classes[cid]
        check("R3.01", f"manifest: {cid} link_classification valid "
              f"({'/'.join(sorted(VALID_LINK_CLASSIFICATIONS))})",
              cls in VALID_LINK_CLASSIFICATIONS, f"classification={cls}")
    unknown_classes = {cls for cls in link_classes.values()
                       if cls not in VALID_LINK_CLASSIFICATIONS}
    check("R3.02", "manifest: no unknown link classifications (e.g. GARBAGE)",
          not unknown_classes, f"unknown={sorted(unknown_classes)}")

    # ── R4: MAPPED components reference canonical contract ID(s) R1-R17 ─
    for cid in sorted(by_cid):
        c = by_cid[cid]
        if link_classes[cid] != "MAPPED":
            continue  # non-route classifications may reference contracts for composition
        canon_list = canonical_contracts(c)
        check("R4.01", f"manifest: MAPPED component {cid} references canonical "
              f"contract ID(s) R1-R17",
              all(rid in by_rid for rid in canon_list) and len(canon_list) >= 1,
              f"canonical_contracts={canon_list}")

    # ── V-03: endpoint path resolution across every classification ────────
    registry_paths = set(paths) | set(composed_index.keys()) | superseded_paths
    for cid in sorted(by_cid):
        c = by_cid[cid]
        _, path = extract_endpoint(c.get("api_contract", ""))
        if path:
            check("V-03.01", f"manifest: {cid} endpoint path resolves to registry "
                  f"contract, composed operation, or superseded path",
                  path in registry_paths,
                  f"cid={cid} path={path}")

    # ── V-01 / V-08: method validity + path-to-contract match ──
    for cid in mapped_cids:
        c = by_cid[cid]
        canon_list = canonical_contracts(c)
        method_cell, path = extract_endpoint(c.get("api_contract", ""))
        # V-08: every declared method token must be valid and parseable.
        declared_tokens, malformed = parse_method_cell(
            re.match(r"\s*([A-Za-z/]+)\s+", c.get("api_contract", "") or "")
            .group(1) if re.match(r"\s*([A-Za-z/]+)\s+",
                                   c.get("api_contract", "") or "") else "")
        check(f"V-08.01", f"manifest: {cid} HTTP method declaration is "
              f"parseable and valid",
              not malformed and bool(declared_tokens),
              f"cid={cid} method_cell={method_cell!r} "
              f"tokens={sorted(declared_tokens)}")
        ok = False
        detail_parts = []
        for rid in canon_list:
            reg_path = rid_to_path.get(rid)
            detail_parts.append(f"{rid}={reg_path}")
            if path == reg_path:
                ok = True
                # V-01: every declared method compatible with contract methods
                # (strict: all declared methods must be compatible).
                check(f"V-01.01", f"manifest: {cid} HTTP method(s) valid for "
                      f"contract {rid}",
                      declared_tokens <= rid_to_methods.get(rid, set()),
                      f"cid={cid} methods={sorted(declared_tokens)} contract={rid} "
                      f"methods={sorted(rid_to_methods.get(rid, set()))}")
            elif path in composed_index and composed_index[path]["via"] == rid:
                ok = True
                op_method = composed_index[path]["method"]
                check(f"V-01.02", f"manifest: {cid} HTTP method(s) valid for "
                      f"composed op {path}",
                      declared_tokens <= {op_method},
                      f"cid={cid} methods={sorted(declared_tokens)} op={path} "
                      f"via={rid} op_method={op_method}")
        check("V-03.02", f"manifest: MAPPED component {cid} path matches registry "
              f"contract path(s)",
              ok, f"path={path} -> {' | '.join(detail_parts)}")

    # ── V-04: MAPPED components must not carry unresolved markers ─────────
    for cid in mapped_cids:
        c = by_cid[cid]
        backend = (c.get("backend_service", "") or "").strip()
        pstate = (c.get("persistent_state", "") or "").strip()
        check(f"V-04.01", f"manifest: MAPPED component {cid} backend_service is "
              f"not an unresolved marker",
              backend and backend.upper() not in UNRESOLVED_MARKERS,
              f"cid={cid} backend_service={backend!r}")
        check(f"V-04.02", f"manifest: MAPPED component {cid} persistent_state is "
              f"not an unresolved marker",
              pstate and pstate.upper() not in UNRESOLVED_MARKERS,
              f"cid={cid} persistent_state={pstate!r}")

    # ── V-06: component gates cover contract-required gates (superset) ────
    for cid in mapped_cids:
        c = by_cid[cid]
        component_gates = set(c.get("authority_gates", []))
        required = set()
        for rid in canonical_contracts(c):
            required |= rid_to_gates.get(rid, set())
        check(f"V-06.01", f"manifest: MAPPED component {cid} authority gates cover "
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
            check("R6.01", f"manifest: MAPPED component {cid} listed under "
                  f"contract {rid} in reverse mapping",
                  cid in listed,
                  f"contract={rid} listed={sorted(listed)}")

    for rid, ref_cids in reverse_mapping_by_contract.items():
        check("R6.02", f"manifest: reverse_mapping contract key {rid} is "
              f"canonical (R1-R17)",
              rid in by_rid, f"unknown key {rid}")
        for ref_cid in ref_cids:
            check("R6.03", f"manifest: reverse_mapping {rid} references known "
                  f"component {ref_cid}",
                  ref_cid in by_cid,
                  f"unknown component {ref_cid}" if ref_cid not in by_cid else "")
            if ref_cid in by_cid:
                ref_claims = canonical_contracts(by_cid[ref_cid])
                check("R6.04", f"manifest: reverse_mapping {rid} -> {ref_cid} "
                      f"is claimed by {ref_cid}",
                      rid in ref_claims,
                      f"ref_cid={ref_cid} claims={ref_claims}")

    for cid in mapped_cids:
        canon_list = canonical_contracts(by_cid[cid])
        owning = sorted([rid for rid, refs in by_contract.items() if cid in refs])
        check("R6.05", f"manifest: MAPPED component {cid} appears under exactly "
              f"its canonical contract(s)",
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
    check("R7.01", "manifest: orphan_contracts R-IDs are canonical (R1-R17)",
          orphaned_rids <= set(by_rid), f"orphaned={sorted(orphaned_rids)}")

    for rid in sorted(orphaned_rids):
        check("R7.02", f"manifest: orphaned contract {rid} has no MAPPED consumers",
              mapped_consumers.get(rid, 0) == 0,
              f"contract={rid} MAPPED consumers={mapped_consumers.get(rid, 0)}")

    unclaimed_all = sorted(rid for rid in by_rid
                           if mapped_consumers.get(rid, 0) == 0
                           and rid not in orphaned_rids)
    check("R7.03", "manifest: every canonical contract R1-R17 has consumers or "
          "an orphan disposition",
          not unclaimed_all, f"consumerless non-orphan contracts={unclaimed_all}")

    print(f"    MAPPED consumers per contract: " +
          ", ".join(f"{rid}={mapped_consumers[rid]}" for rid in sorted(by_rid)))

    # ── R8: MAPPED components have complete mandatory relationships ───────
    for cid in mapped_cids:
        c = by_cid[cid]
        gates = c.get("authority_gates", [])
        check("R8.01", f"manifest: MAPPED component {cid} has non-empty "
              f"authority_gates subset of G1-G7",
              bool(gates) and set(gates) <= AUTHORITY_GATES,
              f"cid={cid} gates={gates}")
        at = c.get("acceptance_test", "") or ""
        check("R8.02", f"manifest: MAPPED component {cid} has non-empty "
              f"acceptance_test",
              bool(at.strip()), f"cid={cid}")

    # ── R9: superseded endpoints never active under any classification ─────
    for cid in sorted(by_cid):
        c = by_cid[cid]
        _, path = extract_endpoint(c.get("api_contract", ""))
        if path in superseded_paths:
            check("R9.01", f"manifest: obsolete path {path} not used by "
                  f"component {cid} unless classified SUPERSEDED",
                  c.get("link_classification") == "SUPERSEDED",
                  f"cid={cid} classification={c.get('link_classification')} "
                  f"path={path}")

    # ── V-05: registry/Markdown (§2.1) consistency ────────────────────────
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
        md_methods, md_malformed = parse_method_cell(method_cell)
        md_by_rid[rid] = {"path": md_path, "methods": md_methods,
                          "class": cls, "malformed": md_malformed}
    # V-07: Markdown §2.1 registry must declare exactly R1-R17, no missing,
    # no duplicate, no empty record.
    md_row_counts = {}
    for rid, _path_cell, _method_cell, class_cell in md_rows:
        cls = class_cell.strip()
        if cls not in {"CANONICAL", "UNMAPPED", "COMPOSED", "CLIENT_ONLY",
                       "SUPERSEDED"}:
            continue  # §2 table contract-name rows are not registry rows
        md_row_counts[rid] = md_row_counts.get(rid, 0) + 1
    md_rids = set(md_by_rid.keys())
    missing_md = sorted(expected_rids - md_rids)
    dup_md = sorted({rid for rid, count in md_row_counts.items() if count > 1})
    extra_md = sorted(md_rids - expected_rids)
    check("V-07.01", "markdown: Markdown registry declares exactly R1-R17 "
          "(no missing records)", not missing_md,
          f"missing={missing_md}")
    check("V-07.02", "markdown: Markdown registry has no duplicate records",
          not dup_md, f"duplicate={dup_md}")
    check("V-07.02b", "markdown: Markdown registry has no extra records",
          not extra_md, f"extra={extra_md}")
    for rid, row in md_by_rid.items():
        if rid not in by_rid:
            continue
        check(f"V-07.03", f"markdown: {rid} record is non-empty",
              bool(row["path"]) and bool(row["class"]),
              f"path={row['path']!r} class={row['class']!r}")
    for rid, row in md_by_rid.items():
        if rid not in by_rid:
            continue
        reg = by_rid[rid]
        reg_methods = rid_to_methods.get(rid, set())
        valid_md = {m for m in row["methods"] if m in VALID_HTTP_METHODS}
        check("V-05.01", f"markdown: {rid} canonical path matches registry",
              row["path"] == reg.get("canonical_path"),
              f"markdown={row['path']!r} registry={reg.get('canonical_path')!r}")
        check("V-05.02", f"markdown: {rid} HTTP methods match registry",
              valid_md == reg_methods,
              f"markdown={sorted(valid_md)} registry={sorted(reg_methods)}")
        check("V-05.03", f"markdown: {rid} classification matches registry",
              row["class"] == reg.get("classification"),
              f"markdown={row['class']!r} registry={reg.get('classification')!r}")
        if row["malformed"]:
            check("V-08.02", f"markdown: {rid} method declaration is valid "
                  f"(no malformed tokens)",
                  False, f"methods={row['methods']}")

    # ── V-10: component-map reconciliation against manifest ─────────────
    # V-10.00: component map required and nonempty (fatal exit handled above).
    cm_rows = re.findall(
        r"\|\s*([A-Z]{2}-\d{2})\s*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|"
        r"([^|]*)\|([^|]*)\|", component_map_raw)
    cm_cids = [cm_cid for cm_cid, _, _ in cm_rows]
    cm_dupes = sorted({cid for cid in cm_cids if cm_cids.count(cid) > 1})
    check("V-10.01", "component-map: exactly 47 unique expected component rows",
          set(cm_cids) == EXPECTED_CIDS and len(cm_cids) == len(EXPECTED_CIDS),
          f"rows={len(cm_cids)} unique={len(set(cm_cids))}")
    missing_cm = sorted(EXPECTED_CIDS - set(cm_cids))
    check("V-10.02", "component-map: no missing component rows", not missing_cm,
          f"missing={missing_cm}")
    check("V-10.03", "component-map: no duplicate component rows", not cm_dupes,
          f"duplicate={cm_dupes}")
    unknown_cm = sorted(set(cm_cids) - EXPECTED_CIDS)
    check("V-10.04", "component-map: no unknown component rows", not unknown_cm,
          f"unknown={unknown_cm}")

    # Manifest relationship lookup by CID.
    manifest_rel = {}
    for c in components:
        cid = c.get("cid")
        m_methods, m_path = extract_endpoint(c.get("api_contract", "") or "")
        manifest_rel[cid] = {
            "canonical_contracts": canonical_contracts(c),
            "link_classification": link_classes[cid],
            "path": m_path,
            "methods": m_methods,
        }

    for cm_cid, cm_api_cell, cm_ds_cell in cm_rows:
        if cm_cid not in by_cid:
            continue  # unknown row already flagged by V-10.04
        expected = manifest_rel[cm_cid]
        cm_methods, cm_path = extract_endpoint(cm_api_cell)
        ds_lower = (cm_ds_cell or "").lower()

        # Component-map classification derived from Proposed API cell:
        # superseded path → SUPERSEDED; real path → MAPPED; "UNMAPPED"/"none"/
        # no path → UNMAPPED. (Persistent DS "UNMAPPED" annotations describe
        # authority, not route presence, and must not override a documented
        # proposed route.)
        if cm_path in superseded_paths:
            cm_class = "SUPERSEDED"
        elif cm_path:
            cm_class = "MAPPED"
        elif "unmapped" in ds_lower:
            cm_class = "UNMAPPED"
        else:
            cm_class = "UNMAPPED"

        manifest_lc = expected["link_classification"]
        m_path = expected["path"]
        # Resolve component-map path to a contract (canonical or composed).
        resolved_contract = None
        if cm_path:
            for rid, reg_path in rid_to_path.items():
                if cm_path == reg_path:
                    resolved_contract = rid
                    break
            if resolved_contract is None:
                for path, info in composed_index.items():
                    if cm_path == path:
                        resolved_contract = info["via"]
                        break
        # Route-name fallback for manifest api_contracts such as
        # "R13 /tasks" (adapter-documented routes without a clean
        # /api/weaver/v1/ path).
        m_path_eff = m_path
        if m_path_eff is None and cm_path:
            last_seg = cm_path.rsplit("/", 1)[-1]
            if last_seg in (by_cid[cm_cid].get("api_contract", "") or ""):
                m_path_eff = cm_path

        if manifest_lc == "MAPPED":
            # Strict: component-map must classify MAPPED and agree on path,
            # resolved contract, and methods.
            check(f"V-10.05", f"component-map: {cm_cid} classification MAPPED "
                  f"matches manifest MAPPED",
                  cm_class == "MAPPED",
                  f"component-map={cm_class} manifest={manifest_lc}")
            if cm_class == "MAPPED":
                check(f"V-10.05", f"component-map: {cm_cid} path resolves to a "
                      f"manifest contract",
                      resolved_contract in expected["canonical_contracts"],
                      f"path={cm_path} resolved={resolved_contract} "
                      f"manifest_contracts={expected['canonical_contracts']}")
                check(f"V-10.05", f"component-map: {cm_cid} API path equals "
                      f"manifest api_contract path",
                      cm_path == m_path_eff,
                      f"component-map={cm_path} manifest={m_path_eff}")
                check(f"V-10.05", f"component-map: {cm_cid} HTTP method(s) match "
                      f"manifest contract(s)",
                      bool(cm_methods) and all(
                          m in rid_to_methods.get(resolved_contract, set()) or
                          (cm_path in composed_index
                           and m == composed_index[cm_path]["method"])
                          for m in cm_methods),
                      f"path={cm_path} methods={sorted(cm_methods)}")
        elif manifest_lc == "SUPERSEDED":
            check(f"V-10.05", f"component-map: {cm_cid} classification "
                  f"SUPERSEDED matches manifest SUPERSEDED",
                  cm_class == "SUPERSEDED",
                  f"component-map={cm_class} manifest={manifest_lc}")
        else:  # manifest UNMAPPED
            if cm_class == "MAPPED":
                # Documented proposed path for an UNMAPPED-manifest component
                # (adapter / not-yet-authoritative). Path must agree; route
                # must resolve to a registered contract.
                check(f"V-10.05", f"component-map: {cm_cid} proposed path "
                      f"resolves to a registered contract",
                      resolved_contract is not None,
                      f"path={cm_path} resolved={resolved_contract}")
                check(f"V-10.05", f"component-map: {cm_cid} proposed path "
                      f"agrees with manifest api_contract path",
                      cm_path == m_path_eff,
                      f"component-map={cm_path} manifest={m_path_eff}")
            else:
                # Both UNMAPPED: no path on either side.
                check(f"V-10.05", f"component-map: {cm_cid} classification "
                      f"UNMAPPED matches manifest UNMAPPED",
                      cm_class == "UNMAPPED",
                      f"component-map={cm_class} manifest={manifest_lc}")
                check(f"V-10.05", f"component-map: {cm_cid} has no API path "
                      f"when manifest is UNMAPPED",
                      cm_path is None and m_path is None,
                      f"component-map={cm_path} manifest={m_path}")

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
