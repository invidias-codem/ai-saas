#!/usr/bin/env python3
"""WVR-PAR-01.5 / WP-2 — deterministic fail-closed traceability validator.

Reads TWO machine-readable sources of record and derives every result from them:
  docs/architecture/weaver-experience/canonical_registry.json  (R1-R17 canonical registry)
  docs/architecture/weaver-experience/traceability_manifest.json (47 component entries)

No PASS totals are hardcoded; every count is computed from the files. The validator
loads the registry rather than validating a hardcoded dictionary against itself.
Exits 0 when all checks pass, nonzero otherwise. Stdlib only; docs-only, zero
production source writes.

Usage:
    python3 validate_traceability.py [manifest_path] [registry_path]
    (defaults to the two files next to this script)
"""

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REGISTRY_DEFAULT = HERE / "canonical_registry.json"
MANIFEST_DEFAULT = HERE / "traceability_manifest.json"

VALID_LINK_CLASSIFICATIONS = {"MAPPED", "UNMAPPED", "CLIENT_ONLY", "SUPERSEDED"}
AUTHORITY_GATES = {f"G{i}" for i in range(1, 8)}

# Expected component ID universe (rule 2): GP-01-10, WE-01-11, AP-01-18, LO-01-08.
EXPECTED_CIDS = (
    {f"GP-{i:02d}" for i in range(1, 11)}
    | {f"WE-{i:02d}" for i in range(1, 12)}
    | {f"AP-{i:02d}" for i in range(1, 19)}
    | {f"LO-{i:02d}" for i in range(1, 9)}
)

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


def canonical_contracts(component):
    """Return the list of canonical contract IDs claimed by a component."""
    contracts = component.get("canonical_contracts")
    if contracts:
        return [str(c) for c in contracts]
    single = component.get("canonical_contract")
    return [single] if single else []


def main(argv):
    manifest_path = Path(argv[1]) if len(argv) > 1 else MANIFEST_DEFAULT
    registry_path = Path(argv[2]) if len(argv) > 2 else REGISTRY_DEFAULT

    manifest_raw, manifest = load_json(manifest_path, "manifest")
    registry_raw, registry = load_json(registry_path, "registry")

    contracts = registry.get("contracts", [])
    composed_ops = registry.get("composed_operations", [])
    superseded_paths = set(registry.get("superseded_paths", []))

    # ── Rule 1: registry integrity ────────────────────────────────────────
    contract_ids = [c.get("contract_id") for c in contracts]
    dupes = sorted({cid for cid in contract_ids if contract_ids.count(cid) > 1})
    check("registry: no duplicate contract IDs", not dupes,
          ", ".join(dupes) if dupes else "")
    expected_rids = {f"R{i}" for i in range(1, 18)}
    check("registry: exactly 17 contracts R1-R17",
          set(contract_ids) == expected_rids,
          f"got {sorted(contract_ids)}")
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
        check(f"registry: {cid} has HTTP methods", bool(c.get("methods")),
              f"cid={cid}")
        check(f"registry: {cid} classification valid",
              c.get("classification") in {"CANONICAL", "UNMAPPED", "COMPOSED", "CLIENT_ONLY", "SUPERSEDED"},
              f"cid={cid} class={c.get('classification')}")
        check(f"registry: {cid} has delegation targets (or documented UNMAPPED gap)",
              bool(c.get("delegation_targets")) or
              (c.get("classification") == "UNMAPPED" and bool(c.get("unresolved_dependencies"))),
              f"cid={cid} targets={c.get('delegation_targets')} deps={c.get('unresolved_dependencies')}")
        check(f"registry: {cid} has authority gates", bool(c.get("authority_gates")),
              f"cid={cid}")
        check(f"registry: {cid} gates subset of G1-G7",
              set(c.get("authority_gates", [])) <= AUTHORITY_GATES,
              f"cid={cid} gates={c.get('authority_gates')}")
        check(f"registry: {cid} has unresolved dependencies list",
              isinstance(c.get("unresolved_dependencies"), list), f"cid={cid}")
    by_rid = {c.get("contract_id"): c for c in contracts}
    rid_to_path = {c.get("contract_id"): c.get("canonical_path") for c in contracts}

    # Composed operation index: composed path -> {via contract, op id}
    composed_index = {}
    for op in composed_ops:
        composed_index[op.get("canonical_path")] = {
            "via": op.get("composed_via"),
            "op": op.get("operation_id"),
        }

    # ── Rule 2: manifest loads; exactly 47 unique component IDs ───────────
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

    # ── Rule 9 (computed totals, mutually exclusive, sum to 47) ───────────
    totals = {"MAPPED": len(mapped_cids), "UNMAPPED": len(unmapped_cids),
              "SUPERSEDED": len(superseded_cids), "CLIENT_ONLY": len(client_only_cids)}
    check("manifest: classification totals sum to 47",
          sum(totals.values()) == len(EXPECTED_CIDS),
          f"sum={sum(totals.values())} totals={totals}")
    print(f"    classification totals: MAPPED={totals['MAPPED']} UNMAPPED={totals['UNMAPPED']} "
          f"SUPERSEDED={totals['SUPERSEDED']} CLIENT_ONLY={totals['CLIENT_ONLY']}")

    # ── Rule 3: references resolve or carry explicit non-route
    #      classification; unknown classifications fail ────────────────────
    for cid in sorted(by_cid):
        cls = link_classes[cid]
        check(f"manifest: {cid} link_classification valid ({'/'.join(sorted(VALID_LINK_CLASSIFICATIONS))})",
              cls in VALID_LINK_CLASSIFICATIONS,
              f"classification={cls}")
    unknown_classes = {cls for cls in link_classes.values() if cls not in VALID_LINK_CLASSIFICATIONS}
    check("manifest: no unknown link classifications (e.g. GARBAGE)",
          not unknown_classes, f"unknown={sorted(unknown_classes)}")

    # classification/contract consistency: MAPPED requires canonical contract(s);
    # non-MAPPED classifications may legitimately reference a contract for
    # composition (e.g. AP-10 → R13 adapter over existing services while
    # Weaver-authoritative task state remains UNMAPPED), so they are exempt.
    for cid in sorted(by_cid):
        c = by_cid[cid]
        if link_classes[cid] != "MAPPED":
            continue  # non-route classifications may reference contracts for composition
        canon_list = canonical_contracts(c)
        check(f"manifest: MAPPED component {cid} references canonical contract ID(s) R1-R17",
              all(rid in by_rid for rid in canon_list) and len(canon_list) >= 1,
              f"canonical_contracts={canon_list}")

    # ── Rule 10: registry/document divergence + path-to-contract mismatch ──
    for cid in mapped_cids:
        c = by_cid[cid]
        canon_list = canonical_contracts(c)
        path_match = re.search(r"/api/weaver/v1/[A-Za-z0-9_/{}.-]+", c.get("api_contract", "") or "")
        path = path_match.group(0) if path_match else None
        ok = False
        detail_parts = []
        for rid in canon_list:
            reg_path = rid_to_path.get(rid)
            detail_parts.append(f"{rid}={reg_path}")
            if path == reg_path:
                ok = True
            elif path in composed_index and composed_index[path]["via"] == rid:
                ok = True  # documented composed sub-surface of this contract
        check(f"manifest: MAPPED component {cid} path matches registry contract path(s)",
              ok,
              f"path={path} -> {' | '.join(detail_parts)}")

    # ── Rule 4: forward and reverse mappings agree (keyed by R-ID) ────────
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
            check(f"manifest: MAPPED component {cid} listed under contract {rid} in reverse mapping",
                  cid in listed,
                  f"contract={rid} listed={sorted(listed)}")

    for rid, ref_cids in reverse_mapping_by_contract.items():
        check(f"manifest: reverse_mapping contract key {rid} is canonical (R1-R17)",
              rid in by_rid, f"unknown key {rid}")
        for ref_cid in ref_cids:
            check(f"manifest: reverse_mapping {rid} references known component {ref_cid}",
                  ref_cid in by_cid,
                  f"unknown component {ref_cid}" if ref_cid not in by_cid else "")
            if ref_cid in by_cid:
                ref_claims = canonical_contracts(by_cid[ref_cid])
                check(f"manifest: reverse_mapping {rid} -> {ref_cid} is claimed by {ref_cid}",
                      rid in ref_claims,
                      f"ref_cid={ref_cid} claims={ref_claims}")

    for cid in mapped_cids:
        canon_list = canonical_contracts(by_cid[cid])
        owning = sorted([rid for rid, refs in by_contract.items() if cid in refs])
        check(f"manifest: MAPPED component {cid} appears under exactly its canonical contract(s)",
              owning == sorted(canon_list),
              f"owns={owning} claims={sorted(canon_list)}")

    # ── Rule 6: every canonical contract has consumers or orphan disposition ──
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

    referenced_rids = set()
    for cid in mapped_cids:
        referenced_rids.update(canonical_contracts(by_cid[cid]))
    unclaimed = sorted(referenced_rids - {rid for rid in referenced_rids if mapped_consumers.get(rid, 0) > 0} - orphaned_rids)
    check("manifest: every referenced contract has consumers or an orphan disposition",
          not unclaimed, f"unclaimed={unclaimed}")

    # Every canonical contract (whether referenced or not) has consumers or an
    # explicit orphan/reserved disposition.
    contracts_with_consumers = {rid for rid in by_rid if mapped_consumers.get(rid, 0) > 0}
    unclaimed_all = sorted(rid for rid in by_rid
                           if rid not in contracts_with_consumers and rid not in orphaned_rids)
    check("manifest: every canonical contract R1-R17 has consumers or an orphan disposition",
          not unclaimed_all, f"consumerless non-orphan contracts={unclaimed_all}")

    print(f"    MAPPED consumers per contract: " +
          ", ".join(f"{rid}={mapped_consumers[rid]}" for rid in sorted(by_rid)))

    # ── Rule 7: MAPPED components have complete mandatory relationships ──
    for cid in mapped_cids:
        c = by_cid[cid]
        backend = c.get("backend_service", "") or ""
        check(f"manifest: MAPPED component {cid} has non-empty backend_service",
              bool(backend.strip()), f"cid={cid}")
        gates = c.get("authority_gates", [])
        check(f"manifest: MAPPED component {cid} has non-empty authority_gates subset of G1-G7",
              bool(gates) and set(gates) <= AUTHORITY_GATES,
              f"cid={cid} gates={gates}")
        pstate = c.get("persistent_state", "") or ""
        check(f"manifest: MAPPED component {cid} has non-empty persistent_state",
              bool(pstate.strip()), f"cid={cid}")
        at = c.get("acceptance_test", "") or ""
        check(f"manifest: MAPPED component {cid} has non-empty acceptance_test",
              bool(at.strip()), f"cid={cid}")

    # ── Rule 8: superseded endpoints never active ─────────────────────────
    for cid in sorted(by_cid):
        c = by_cid[cid]
        path_match = re.search(r"/api/weaver/v1/[A-Za-z0-9_/{}.-]+", c.get("api_contract", "") or "")
        path = path_match.group(0) if path_match else None
        if path in superseded_paths:
            check(f"manifest: superseded path not MAPPED for component {cid}",
                  c.get("link_classification") != "MAPPED",
                  f"cid={cid} classification={c.get('link_classification')} path={path}")
            check(f"manifest: component {cid} using superseded path is classified SUPERSEDED",
                  c.get("link_classification") == "SUPERSEDED",
                  f"cid={cid} classification={c.get('link_classification')}")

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
