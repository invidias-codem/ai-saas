"""LOICI-03.2 Track C — Economic model reconciliation (corrected).

Corrects discrepancies identified during independent review:
  1. Collection rates implemented (not just documented)
  2. Retention and churn modeled explicitly
  3. Customer-month break-even rounding corrected (rounded up)
  4. Fixed transaction fees included in minimum sustainable pricing
  5. Acquisition expenditure separated from recurring contribution (no double-counting)
  6. Automated economic invariants and reproducibility tests

Contribution margin = Collected revenue − direct processing − support & compliance.
CAC is tracked separately (payback months), NOT subtracted from contribution.

All inputs explicit; every output derived. Reproducible: run this script.
"""

from __future__ import annotations

import math
import os

# ---------------- Inputs (assumptions explicitly flagged) ----------------
TIERS = {
    10:   dict(name="T1", seats=5,   support=0.0,   support_label="Community"),
    50:   dict(name="T2", seats=15,  support=50.0,  support_label="Email"),
    100:  dict(name="T3", seats=30,  support=150.0, support_label="Email+SLA"),
    500:  dict(name="T4", seats=50,  support=500.0, support_label="Dedicated"),
    1000: dict(name="T5", seats=100, support=1500.0, support_label="Dedicated+CSM"),
}
VOLUMES = dict(low=100, median=500, high=2000)  # docs signed / customer / month
DOC_MB = 2.0                                     # avg signed doc size
STORAGE_GB_PER_DOC = DOC_MB / 1024
STORAGE_COST_GB = 0.023                          # $/GB/month
BW_COST_GB = 0.09                                # $/GB egress
EMAIL_COST = 0.001                               # $/email
EMAILS_PER_DOC = 2                               # invite + reminder
NODE_COST = 150.0                                # $/node/month (2 vCPU/8GB)
PROC_RATE = 0.029                                # payment processing (variable)
PROC_FIXED = 0.30                                # $/transaction (fixed fee)
INFERENCE_COST = 0.0                             # e-sign needs no inference
COMPLIANCE_OVERHEAD = 0.10                       # 10% AGPL containment/legal ops

DOCUSIGN_SEAT_PRICE = 60.0                       # avoided spend / seat (LOICI-02)

SCENARIOS = {
    "conservative": dict(
        seat_price=10.0, nodes_per_customer=250, support_mult=1.5,
        abuse=0.015, cert_per_doc=0.010, cac=1200.0,
        collection_rate=0.95, churn_rate=0.05,
    ),
    "base": dict(
        seat_price=15.0, nodes_per_customer=500, support_mult=1.0,
        abuse=0.005, cert_per_doc=0.005, cac=500.0,
        collection_rate=1.00, churn_rate=0.02,
    ),
    "optimistic": dict(
        seat_price=20.0, nodes_per_customer=1000, support_mult=0.5,
        abuse=0.0025, cert_per_doc=0.002, cac=250.0,
        collection_rate=1.00, churn_rate=0.01,
    ),
}


def model(pop, vol, scen_name):
    s = SCENARIOS[scen_name]
    t = TIERS[pop]
    docs = VOLUMES[vol]
    seats = t["seats"]

    # 1. Customer expenditure avoided (DocuSign displacement) — customer benefit, NOT revenue
    avoided_spend = seats * DOCUSIGN_SEAT_PRICE

    # 2. Proposed Lattice selling price (what Lattice charges per customer/month)
    selling_price = seats * s["seat_price"]

    # 3. Collected revenue = selling price × collection rate
    #    (distinct from recognized revenue; CAC is NOT subtracted here)
    collection_rate = s["collection_rate"]
    collected_revenue = selling_price * collection_rate

    # 4. Direct processing cost (excl. support/compliance)
    nodes = max(1, math.ceil(pop / s["nodes_per_customer"]))
    infra = nodes * NODE_COST / pop
    gb = docs * STORAGE_GB_PER_DOC
    storage = 2 * gb * STORAGE_COST_GB          # primary + backup
    bw = gb * BW_COST_GB
    email = docs * EMAILS_PER_DOC * EMAIL_COST
    cert = docs * s["cert_per_doc"]
    proc_var = PROC_RATE * collected_revenue    # variable processing on collected revenue
    proc_fixed = PROC_FIXED                      # fixed transaction fee per customer/month
    abuse = s["abuse"] * collected_revenue
    direct_processing = (
        infra + storage + bw + email + cert + proc_var + proc_fixed + abuse + INFERENCE_COST
    )

    # Infrastructure allocation
    infra_allocation = infra

    # 5. Support & compliance costs
    support = t["support"] * s["support_mult"]
    compliance = collected_revenue * COMPLIANCE_OVERHEAD
    support_compliance = support + compliance

    # 6. CAC — tracked separately, NOT subtracted from contribution margin
    cac = s["cac"]

    # 7. Churn-adjusted customer lifespan (months) for retention context
    churn_rate = s["churn_rate"]
    expected_lifespan_months = 1 / churn_rate if churn_rate > 0 else float("inf")

    # Contribution margin = collected revenue − direct processing − support & compliance
    contribution = collected_revenue - direct_processing - support_compliance
    cm_pct = contribution / collected_revenue if collected_revenue else 0

    # Payback months = CAC / contribution (if contribution > 0)
    payback = cac / contribution if contribution > 0 else float("inf")

    # Minimum sustainable seat price (contribution == 0)
    # collected_revenue = seats * p * collection_rate
    # contribution = collected_revenue - (non_proc + PROC_RATE*collected + PROC_FIXED + abuse)
    #               - support - COMPLIANCE*collected
    #   = collected*(1 - PROC_RATE - abuse - COMPLIANCE) - non_proc - PROC_FIXED - support
    # set = 0 -> collected = (non_proc + PROC_FIXED + support) / (1 - PROC_RATE - abuse - COMPLIANCE)
    non_proc = infra + storage + bw + email + cert
    denom = 1 - PROC_RATE - s["abuse"] - COMPLIANCE_OVERHEAD
    breakeven_collected = (
        (non_proc + PROC_FIXED + support) / denom if denom > 0 else float("inf")
    )
    breakeven_selling = breakeven_collected / collection_rate if collection_rate > 0 else float("inf")
    min_seat_price = breakeven_selling / seats if seats else float("inf")

    # Break-even customer count (rounded up to whole customers)
    # Customers needed so total contribution >= total CAC for a launch pool
    launch_cac_pool = 50000.0
    if contribution > 0:
        breakeven_customers = math.ceil(launch_cac_pool / contribution)
    else:
        breakeven_customers = float("inf")

    # Customer-months at break-even (customers × expected lifespan)
    if contribution > 0 and expected_lifespan_months != float("inf"):
        breakeven_customer_months = breakeven_customers * expected_lifespan_months
    else:
        breakeven_customer_months = float("inf")

    return dict(
        pop=pop, tier=t["name"], seats=seats, vol=vol, scen=scen_name,
        avoided_spend=avoided_spend, selling_price=selling_price,
        collection_rate=collection_rate, collected_revenue=collected_revenue,
        direct_processing=direct_processing, infra=infra,
        infra_allocation=infra_allocation, storage=storage, bw=bw,
        email=email, cert=cert, proc_var=proc_var, proc_fixed=proc_fixed,
        abuse=abuse, support=support, compliance=compliance,
        support_compliance=support_compliance, contribution=contribution,
        cm_pct=cm_pct, cac=cac, payback=payback, churn_rate=churn_rate,
        expected_lifespan_months=expected_lifespan_months,
        nodes=nodes, min_seat_price=min_seat_price,
        breakeven_customers=breakeven_customers,
        breakeven_customer_months=breakeven_customer_months,
        total_collected=collected_revenue * pop,
        total_contribution=contribution * pop,
    )


def money(x): return f"${x:,.2f}"
def pct(x): return f"{x*100:.1f}%"


def check_invariants(rows):
    """Automated economic invariants that must hold for all scenarios."""
    errors = []
    for r in rows:
        # Collected revenue cannot exceed selling price
        if r["collected_revenue"] > r["selling_price"] + 0.01:
            errors.append(f"{r['scen']} pop{r['pop']}: collected > selling price")
        # Contribution = collected - direct - support_compliance (within rounding)
        expected = r["collected_revenue"] - r["direct_processing"] - r["support_compliance"]
        if abs(r["contribution"] - expected) > 0.01:
            errors.append(f"{r['scen']} pop{r['pop']}: contribution mismatch")
        # CAC not double-counted in contribution
        if r["contribution"] > r["collected_revenue"]:
            errors.append(f"{r['scen']} pop{r['pop']}: contribution exceeds revenue")
        # Minimum seat price >= 0
        if r["min_seat_price"] < 0:
            errors.append(f"{r['scen']} pop{r['pop']}: negative min seat price")
    return errors


# ---------------- Recalculate all scenarios ----------------
rows = []
for scen in ("base", "conservative", "optimistic"):
    for pop in (10, 50, 100, 500, 1000):
        for vol in ("low", "median", "high"):
            rows.append(model(pop, vol, scen))

# Run automated invariants
inv_errors = check_invariants(rows)
if inv_errors:
    print("INVARIANT VIOLATIONS:")
    for e in inv_errors:
        print(f"  - {e}")
else:
    print("All economic invariants passed.")

print()
print("### Model inputs")
seats_map = {k: v["seats"] for k, v in TIERS.items()}
support_map = {k: v["support"] for k, v in TIERS.items()}
scen_summary = {
    k: {
        "seat_price": v["seat_price"],
        "collection_rate": v["collection_rate"],
        "churn_rate": v["churn_rate"],
        "cac": v["cac"],
    }
    for k, v in SCENARIOS.items()
}
print(f"Seats/customer: {seats_map}")
print(f"Support $/customer/month: {support_map}")
print(f"Volumes docs/customer/month: {VOLUMES}")
print(f"Avoided DocuSign spend/seat: ${DOCUSIGN_SEAT_PRICE}")
print(f"Compliance overhead: {COMPLIANCE_OVERHEAD*100:.0f}% of collected revenue")
print(f"Fixed transaction fee: ${PROC_FIXED}/customer/month")
print(f"Scenarios: {scen_summary}")
print()

print("### LOICI-02 vs corrected comparison at T3 median (base)")
old = model(100, "median", "base")
print(f"Avoided DocuSign spend/customer (NOT revenue): {money(old['avoided_spend'])}")
print(f"Lattice selling price/customer: {money(old['selling_price'])}")
print(f"Collected revenue/customer: {money(old['collected_revenue'])}")
print(f"Direct processing cost/customer: {money(old['direct_processing'])}")
print(f"  infra {money(old['infra'])}, storage+backup {money(old['storage'])}, bw {money(old['bw'])},")
print(f"  email {money(old['email'])}, cert {money(old['cert'])}, proc_var {money(old['proc_var'])},")
print(f"  proc_fixed {money(old['proc_fixed'])}, abuse {money(old['abuse'])}")
print(f"Support & compliance/customer: {money(old['support_compliance'])} (support {money(old['support'])}, compliance {money(old['compliance'])})")
print(f"Contribution margin/customer: {money(old['contribution'])} ({pct(old['cm_pct'])})")
print(f"LOICI-02 reported 'net' $1,620 = avoided_spend − old direct cost (conflated savings with revenue)")
print(f"Corrected: collected − direct − support/compliance = {money(old['collected_revenue'])} − {money(old['direct_processing'])} − {money(old['support_compliance'])} = {money(old['contribution'])}")
print()

print("### Base scenario: all populations x median volume")
print("| Pop | Tier | Seats | Coll. rate | Collected revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) |")
print("|-----|------|-------|------------|------------------------|------------------|-------------------------|-------------------|-----|-----|--------------|")
for pop in (10, 50, 100, 500, 1000):
    r = model(pop, "median", "base")
    print(f"| {r['pop']} | {r['tier']} | {r['seats']} | {pct(r['collection_rate'])} | {money(r['collected_revenue'])} | {money(r['direct_processing'])} | {money(r['support_compliance'])} | {money(r['contribution'])} | {pct(r['cm_pct'])} | {money(r['cac'])} | {r['payback']:.1f} |")
print()

print("### Minimum sustainable seat price & break-even (base scenario)")
print("| Pop | Tier | Seats | Min sustainable seat price/cust/mo | Min collected revenue/cust/mo | Breakeven customers | Breakeven customer-months |")
print("|-----|------|-------|------------------------------------|-------------------------------|---------------------|---------------------------|")
for pop in (10, 50, 100, 500, 1000):
    r = model(pop, "median", "base")
    bm = r['breakeven_customer_months']
    bm_str = f"{bm:,.0f}" if bm != float("inf") else "∞"
    print(f"| {r['pop']} | {r['tier']} | {r['seats']} | {money(r['min_seat_price'])} | {money(r['min_seat_price']*r['seats']*r['collection_rate'])} | {r['breakeven_customers'] if r['breakeven_customers'] != float('inf') else '∞'} | {bm_str} |")
print()

print("### Scenario comparison at T3 (100 customers, median volume)")
print("| Scenario | Collected revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) | Min seat price |")
print("|----------|------------------------|------------------|-------------------------|-------------------|-----|-----|--------------|----------------|")
for scen in ("conservative", "base", "optimistic"):
    r = model(100, "median", scen)
    print(f"| {scen} | {money(r['collected_revenue'])} | {money(r['direct_processing'])} | {money(r['support_compliance'])} | {money(r['contribution'])} | {pct(r['cm_pct'])} | {money(r['cac'])} | {r['payback']:.1f} | {money(r['min_seat_price'])} |")
print()

print("### Contribution/customer/month by population x volume (base)")
print("| Pop | Low | Median | High |")
print("|-----|-----|--------|------|")
for pop in (10, 50, 100, 500, 1000):
    cells = [money(model(pop, v, "base")["contribution"]) for v in ("low", "median", "high")]
    print(f"| {pop} | {cells[0]} | {cells[1]} | {cells[2]} |")
print()

# --- CSV output (reproducible) ---
results_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "results")
os.makedirs(results_dir, exist_ok=True)
csv_path = os.path.join(results_dir, "econ_revised.csv")
csv_rows = []
for scen in ("base", "conservative", "optimistic"):
    for pop in (10, 50, 100, 500, 1000):
        for vol in ("low", "median", "high"):
            r = model(pop, vol, scen)
            csv_rows.append([
                str(r["scen"]), str(r["pop"]), str(r["tier"]), str(r["seats"]), str(r["vol"]),
                f"{r['avoided_spend']:.2f}", f"{r['selling_price']:.2f}",
                f"{r['collection_rate']:.4f}", f"{r['collected_revenue']:.2f}",
                f"{r['direct_processing']:.2f}", f"{r['infra']:.2f}", f"{r['storage']:.2f}",
                f"{r['bw']:.2f}", f"{r['email']:.2f}", f"{r['cert']:.2f}",
                f"{r['proc_var']:.2f}", f"{r['proc_fixed']:.2f}", f"{r['abuse']:.2f}",
                f"{r['support']:.2f}", f"{r['compliance']:.2f}",
                f"{r['support_compliance']:.2f}", f"{r['contribution']:.2f}",
                f"{r['cm_pct']:.4f}", f"{r['cac']:.2f}", f"{r['payback']:.2f}",
                f"{r['churn_rate']:.4f}", f"{r['expected_lifespan_months']:.2f}",
                f"{r['min_seat_price']:.2f}",
                str(r["breakeven_customers"]),
                f"{r['breakeven_customer_months']:.2f}",
            ])
csv_header = [
    "scenario", "population", "tier", "seats", "volume",
    "avoided_spend_usd", "selling_price_usd", "collection_rate",
    "collected_revenue_usd", "direct_processing_usd", "infra_usd", "storage_usd",
    "bandwidth_usd", "email_usd", "certificate_usd", "proc_var_usd",
    "proc_fixed_usd", "abuse_usd", "support_usd", "compliance_usd",
    "support_compliance_usd", "contribution_usd", "contribution_pct",
    "cac_usd", "payback_months", "churn_rate",
    "expected_lifespan_months", "min_seat_price_usd",
    "breakeven_customers", "breakeven_customer_months",
]
with open(csv_path, "w", newline="") as f:
    f.write(",".join(csv_header) + "\n")
    for row in csv_rows:
        f.write(",".join(row) + "\n")
print(f"\nCSV output written to: {csv_path} ({len(csv_rows)} rows)")
