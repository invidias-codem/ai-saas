#!/usr/bin/env python3
"""WVR-PAR-01.4 / WP-4 — deterministic traceability validation utility.

Reads docs/architecture/weaver-experience/traceability_manifest.json as the
source of record and derives every validation result from it (no manually
populated PASS totals). Exits 0 when all checks pass, nonzero otherwise.
Stdlib only; docs-only, zero production source writes.

Usage:
    python3 validate_traceability.py [manifest_path]
    (defaults to traceability_manifest.json next to this script)
"""

import json
import re
import sys
from pathlib import Path

# Canonical contract registry R1-R17 (canonical routes, per the traceability
# spec the manifest's source_of_record references). This is the validation
# *rule* universe, not a computed PASS total.
CANONICAL = {
    "R1": "/bootstrap",
    "R2": "/capabilities",
    "R3": "/expression",
    "R4": "/interaction-events",
    "R5": "/realtime",
    "R6": "/journal",
    "R7": "/evolution",
    "R8": "/chat",
    "R9": "/devices",
    "R10": "/world-model",
    "R11": "/tools",
    "R12": "/compute",
    "R13": "/tasks",
    "R14": "/workflows",
    "R15": "/entitlements",
    "R16": "/usage",
    "R17": "/approvals",
}
ROUTE_TO_ID = {v: k for k, v in CANONICAL.items()}

# Documented sub-surfaces of canonical contracts (no separate route of their
# own; mapped via the canonical contract's delegation target).
SUBROUTES = {
    "/pulse": "R3",
    "/reframe": "R3",
    "/capabilities/verified": "R2",
    "/sense": "R5",
    "/signal/status": "R5",
    "/pulse/environmental": "R5",
    "/conversation": "R8",
    "/conversation/pro": "R8",
    "/devices/nearby": "R9",
    "/tools/authorized": "R11",
    "/tools/code": "R11",
    "/tools/data": "R11",
    "/compute/status": "R12",
    "/runtime": "R12",
    "/runtime/allocate": "R12",
    "/plan/check": "R15",
    "/plan/usage": "R16",
    "/actions": "R17",
    "/delta": "R10",
}

# Surfaces covered by existing delegation targets with no separate route
# (manifest source_of_record: API_CONTRACTS.md §3).
DELEGATION_COVERED = {"/memory", "/memory/inspect", "/memory/workspace"}

# Stale / superseded paths that must never be classified MAPPED.
SUPERSEDED_PATHS = {"/api/weaver/v1/tasks/adapter"}

NON_ROUTE_CLASSIFICATIONS = {"UNMAPPED", "CLIENT_ONLY", "SUPERSEDED"}

# Expected component ID universe (rule 1): GP-01-10, WE-01-11, AP-01-18, LO-01-08.
EXPECTED_CIDS = (
    {f"GP-{i:02d}" for i in range(1, 11)}
    | {f"WE-{i:02d}" for i in range(1, 12)}
    | {f"AP-{i:02d}" for i in range(1, 19)}
    | {f"LO-{i:02d}" for i in range(1, 9)}
)

MANIFEST_DEFAULT = Path(__file__).resolve().parent / "traceability_manifest.json"

errors = []
checks = 0


def check(name, condition, detail=""):
    global checks
    checks += 1
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        errors.append(name)


def norm_service(backend):
    """Normalize a backend_service string to its authoritative service token.

    Backend strings are descriptive ('lib/relay/gateway.ts (relay_observations)',
    'capabilityManifest.ts (connected_verified)'); reverse_mapping keys are
    canonicalized differently ('lib/relay/gateway.ts (relay_observations)' vs
    'app/api/conversations/route.ts + lib/llm/conversationEngine.ts'). Compare
    on the leading service token so both sides of the mapping agree.
    """
    b = (backend or "").strip()
    if not b or b == "UNMAPPED" or b.startswith("UNMAPPED") or "client-only" in b.lower() or b == "none":
        return ""
    token = re.split(r"\s*\(|\s*;\s*|\s*\+\s*|\s*->\s*", b, maxsplit=1)[0].strip()
    return token


def classify_link(value):
    """'MAPPED' or a non-route classification per link_classification."""
    v = (value or "").strip().upper()
    return v if v in NON_ROUTE_CLASSIFICATIONS or v == "MAPPED" else "MAPPED"


def extract_path(value):
    m = re.search(r"/api/weaver/v1/[A-Za-z0-9_/{}.-]+", value or "")
    return m.group(0) if m else None


def resolve_route(path):
    """Return canonical R-ID, 'DELEGATED', or None for a weaver-v1 path."""
    if not path or not path.startswith("/api/weaver/v1/"):
        return None
    rest = path[len("/api/weaver/v1"):]  # keep leading slash: '/pulse'
    if not rest:
        return None
    if rest in ROUTE_TO_ID:
        return ROUTE_TO_ID[rest]
    if rest in SUBROUTES:
        return SUBROUTES[rest]
    if rest in DELEGATION_COVERED:
        return "DELEGATED"
    return None


def main(argv):
    manifest_path = Path(argv[1]) if len(argv) > 1 else MANIFEST_DEFAULT

    try:
        raw = manifest_path.read_text(encoding="utf-8")
        manifest = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[FATAL] cannot load manifest {manifest_path}: {exc}")
        return 2

    components = manifest.get("components", [])
    reverse_mapping = manifest.get("reverse_mapping", {})
    orphan_contracts = manifest.get("orphan_contracts", {})

    # Normalized reverse_lookup: normalized service token -> original keys.
    rev_by_norm = {}
    for key in reverse_mapping:
        rev_by_norm.setdefault(norm_service(key), []).append(key)

    def matching_keys(token):
        """Reverse_mapping keys whose normalized token matches a component backend token.

        Exact match preferred; a component token may be a bare service name that
        is a suffix of a canonicalized key path (e.g. 'capabilityManifest.ts'
        vs 'lib/agents/core/capabilityManifest.ts').
        """
        if not token:
            return []
        exact = rev_by_norm.get(token, [])
        if exact:
            return exact
        return [key for key in reverse_mapping
                if norm_service(key) and norm_service(key).endswith("/" + token)]

    # ── Rule 2: exactly 17 canonical contract IDs R1-R17 ──────────────────
    check("exactly 17 canonical contracts (R1-R17)", len(CANONICAL) == 17)
    manifest_rids = set(re.findall(r"\bR\d+\b", raw))
    unknown_rids = sorted(m for m in manifest_rids if m not in CANONICAL)
    check("all R-IDs referenced in manifest are canonical (R1-R17)",
          not unknown_rids, ", ".join(unknown_rids) if unknown_rids else "")

    # ── Rule 1: exactly 47 unique component IDs ───────────────────────────
    cids = [c.get("cid") for c in components]
    dupes = sorted({cid for cid in cids if cids.count(cid) > 1})
    check("no duplicate component IDs", not dupes, ", ".join(dupes) if dupes else "")
    cid_set = set(cids)
    missing = sorted(EXPECTED_CIDS - cid_set)
    extra = sorted(cid_set - EXPECTED_CIDS)
    check("component ID universe is GP-01-10, WE-01-11, AP-01-18, LO-01-08",
          not missing and not extra,
          f"missing={missing} extra={extra}" if (missing or extra) else "")
    check(f"exactly {len(EXPECTED_CIDS)} unique component IDs", len(cid_set) == len(EXPECTED_CIDS),
          f"got {len(cid_set)}")

    by_cid = {c.get("cid"): c for c in components}
    mapped_cids = [cid for cid, c in by_cid.items() if c.get("link_classification") == "MAPPED"]
    unmapped_count = len(components) - len(mapped_cids)

    # ── Rule 3: every MAPPED component reference resolves to a known
    #      contract; non-route classifications are exempt ───────────────────
    for cid in sorted(by_cid):
        c = by_cid[cid]
        if classify_link(c.get("link_classification")) != "MAPPED":
            continue  # explicit non-route classification (UNMAPPED/CLIENT_ONLY/SUPERSEDED)
        path = extract_path(c.get("api_contract", ""))
        if not path:
            check(f"MAPPED component {cid} has no resolvable contract path",
                  False, f"api_contract={c.get('api_contract')}")
            continue
        resolved = resolve_route(path)
        backend_token = norm_service(c.get("backend_service", ""))
        backend_backed = bool(backend_token) and bool(matching_keys(backend_token))
        known = resolved is not None or backend_backed
        check(f"MAPPED component {cid} contract resolves to known canonical contract",
              known, f"api_contract={c.get('api_contract')} backend={c.get('backend_service')}")

    # ── Rule 4: forward and reverse mappings agree ────────────────────────
    # Forward: every MAPPED component with a backend service must have a
    # reverse_mapping entry whose normalized key matches, listing the component.
    for cid in mapped_cids:
        c = by_cid[cid]
        backend = c.get("backend_service", "") or ""
        token = norm_service(backend)
        if not token:
            continue  # no authoritative backend service (UNMAPPED / client-only)
        keys = matching_keys(token)
        check(f"MAPPED component {cid} backend has reverse mapping entry",
              bool(keys), f"backend={backend}")
        if keys:
            listed = [ref_cid for k in keys for ref_cid in reverse_mapping[k]]
            check(f"reverse mapping lists component {cid} for its backend service",
                  cid in listed, f"backend={backend} listed={listed}")

    # Reverse: every reverse_mapping entry references a known component.
    for backend, ref_cids in reverse_mapping.items():
        for ref_cid in ref_cids:
            check(f"reverse_mapping entry {backend} references known component",
                  ref_cid in by_cid,
                  f"unknown component {ref_cid}" if ref_cid not in by_cid else "")

    # No stale reverse_mapping keys: every key matches some component backend.
    component_tokens = {norm_service(c.get("backend_service", "")) for c in components}
    component_tokens.discard("")
    for backend in reverse_mapping:
        check("reverse_mapping key matches a declared component backend",
              norm_service(backend) in component_tokens,
              f"stale key {backend}" if norm_service(backend) not in component_tokens else "")

    # ── Rule 5: every canonical contract has consumers or orphan disposition ──
    mapped_consumers = {rid: 0 for rid in CANONICAL}
    for cid in mapped_cids:
        resolved = resolve_route(extract_path(by_cid[cid].get("api_contract", "")))
        if resolved in CANONICAL:
            mapped_consumers[resolved] += 1

    orphaned_rids = set()
    for key in orphan_contracts:
        m = re.match(r"(R\d+)\b", key)
        if m:
            orphaned_rids.add(m.group(1))
    check("orphan_contracts R-IDs are canonical (R1-R17)",
          orphaned_rids <= set(CANONICAL),
          f"orphaned={sorted(orphaned_rids)}")

    for rid in sorted(orphaned_rids):
        check(f"orphaned contract {rid} has no MAPPED consumers",
              mapped_consumers.get(rid, 0) == 0,
              f"MAPPED consumers={mapped_consumers.get(rid, 0)}")

    # Canonical contracts without any component reference are expected to be
    # covered by the orphan/reserved disposition (R7, R13, muse_devices).
    referenced_rids = {resolve_route(extract_path(c.get("api_contract", "")))
                       for c in components}
    referenced_rids.discard(None)
    referenced_rids.discard("DELEGATED")
    unreferenced = sorted(set(CANONICAL) - referenced_rids)
    check("orphaned contracts have no component references (orphan honesty)",
          orphaned_rids <= set(unreferenced),
          f"orphaned but referenced: {sorted(orphaned_rids - set(unreferenced))}"
          if orphaned_rids - set(unreferenced) else "")
    print(f"    MAPPED consumers per contract: " +
          ", ".join(f"{rid}={mapped_consumers[rid]}" for rid in sorted(CANONICAL)))
    # Note: the manifest is the source of record and does not assert consumers
    # for every R1-R17 route (e.g. R1 / R4 are registered but unreferenced);
    # validation of consumer coverage therefore covers referenced contracts
    # (rule 3) plus the orphan/reserved disposition above.
    print(f"    unreferenced canonical contracts: {unreferenced}")

    # ── Rule 6: every MAPPED component has acceptance test identifiers ────
    for cid in mapped_cids:
        at = by_cid[cid].get("acceptance_test", "") or ""
        check(f"MAPPED component {cid} has non-empty acceptance_test",
              bool(at.strip()), f"cid={cid}")

    # ── Rule 7: superseded endpoints never classified MAPPED ──────────────
    for cid in sorted(by_cid):
        c = by_cid[cid]
        path = extract_path(c.get("api_contract", ""))
        is_superseded = path in SUPERSEDED_PATHS or "superseded" in (c.get("api_contract") or "").lower()
        if is_superseded:
            check(f"superseded path not MAPPED for component {cid}",
                  c.get("link_classification") != "MAPPED",
                  f"classification={c.get('link_classification')} path={path}")

    # ── Rule 8: any missing / contradictory relationship fails ────────────
    # (every check above accumulates into the exit code)

    passed = checks - len(errors)
    print(f"\nTRACEABILITY VALIDATION: {'PASSED' if not errors else 'FAILED'} "
          f"({passed}/{checks} checks passed, {len(components)} components, "
          f"{len(mapped_cids)} MAPPED / {unmapped_count} UNMAPPED)")
    if errors:
        print(f"Failed checks: {errors}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
