"""LOICI-03 Phase E — Revised unit economics model (corrected).

Separates customer expenditure avoided (customer benefit, NOT Lattice revenue)
from Lattice's actual revenue (seats x Lattice seat price).
Contribution margin = Actual revenue − direct processing costs − support & compliance.

All inputs explicit; every output derived. Reproducible: run this script.
"""

import math

# ---------------- Inputs (assumptions explicitly flagged) ----------------
TIERS = {
    10:   dict(name="T1", seats=5,   support=0.0,   support_label="Community"),
    50:   dict(name="T2", seats=15,  support=50.0,  support_label="Email"),
    100:  dict(name="T3", seats=30,  support=150.0, support_label="Email+SLA"),
    500:  dict(name="T4", seats=50,  support=500.0, support_label="Dedicated"),
    1000: dict(name="T5", seats=100, support=1500.0, support_label="Dedicated+CSM"),
}
VOLUMES = dict(low=100, median=500, high=2000)        # docs signed / customer / month
DOC_MB = 2.0                                          # avg signed doc size
STORAGE_GB_PER_DOC = DOC_MB / 1024
STORAGE_COST_GB = 0.023                               # $/GB/month
BW_COST_GB = 0.09                                     # $/GB egress
EMAIL_COST = 0.001                                    # $/email
EMAILS_PER_DOC = 2                                    # invite + reminder
NODE_COST = 150.0                                     # $/node/month (2 vCPU/8GB)
PROC_RATE = 0.029                                     # payment processing
PROC_FIXED = 0.30                                     # $/transaction
INFERENCE_COST = 0.0                                  # e-sign needs no inference
COMPLIANCE_OVERHEAD = 0.10                            # 10% AGPL containment/legal ops (LOICI-02 finding)

DOCUSIGN_SEAT_PRICE = 60.0                            # avoided spend / seat (LOICI-02)
SCENARIOS = {
    "conservative": dict(seat_price=10.0, nodes_per_customer=250, support_mult=1.5,
                         abuse=0.015, cert_per_doc=0.010, cac=1200.0),
    "base":         dict(seat_price=15.0, nodes_per_customer=500, support_mult=1.0,
                         abuse=0.005, cert_per_doc=0.005, cac=500.0),
    "optimistic":   dict(seat_price=20.0, nodes_per_customer=1000, support_mult=0.5,
                         abuse=0.0025, cert_per_doc=0.002, cac=250.0),
}


def model(pop, vol, scen_name):
    s = SCENARIOS[scen_name]; t = TIERS[pop]; docs = VOLUMES[vol]
    seats = t["seats"]

    # 1. Customer expenditure avoided (DocuSign displacement) — customer benefit, NOT revenue
    avoided_spend = seats * DOCUSIGN_SEAT_PRICE

    # 2. Proposed Lattice selling price (what Lattice charges per customer/month)
    selling_price = seats * s["seat_price"]

    # 3. Actual revenue (assume 100% collection of selling price)
    revenue = selling_price

    # 4. Direct processing cost (excl. support/compliance)
    nodes = max(1, math.ceil(pop / s["nodes_per_customer"]))
    infra = nodes * NODE_COST / pop
    gb = docs * STORAGE_GB_PER_DOC
    storage = 2 * gb * STORAGE_COST_GB            # primary + backup
    bw = gb * BW_COST_GB
    email = docs * EMAILS_PER_DOC * EMAIL_COST
    cert = docs * s["cert_per_doc"]
    proc = PROC_RATE * revenue + PROC_FIXED
    abuse = s["abuse"] * revenue
    direct_processing = infra + storage + bw + email + cert + proc + abuse + INFERENCE_COST

    # Infrastructure allocation (share of direct processing)
    infra_allocation = infra

    # 5. Support & compliance costs
    support = t["support"] * s["support_mult"]
    compliance = revenue * COMPLIANCE_OVERHEAD
    support_compliance = support + compliance

    # 6. CAC (assumption; not evidenced by LOICI-01/02)
    cac = s["cac"]

    # Contribution margin = revenue − direct processing − support & compliance
    contribution = revenue - direct_processing - support_compliance
    cm_pct = contribution / revenue if revenue else 0

    # Payback months = CAC / contribution (if contribution > 0)
    payback = cac / contribution if contribution > 0 else float("inf")

    # Minimum sustainable seat price = price where contribution == 0
    # revenue = seats * p; direct = fixed_part + PROC_RATE*revenue + abuse_rate*revenue
    # contribution = revenue - direct_processing - support - compliance
    #   = revenue - (non_proc + PROC_RATE*revenue + abuse*revenue) - support - COMPLIANCE*revenue
    #   = revenue*(1 - PROC_RATE - abuse - COMPLIANCE) - non_proc - support
    # set = 0 -> revenue = (non_proc + support) / (1 - PROC_RATE - abuse - COMPLIANCE)
    non_proc = infra + storage + bw + email + cert          # per-customer fixed/variable non-processing
    denom = 1 - PROC_RATE - s["abuse"] - COMPLIANCE_OVERHEAD
    breakeven_revenue = (non_proc + support) / denom if denom > 0 else float("inf")
    min_seat_price = breakeven_revenue / seats if seats else float("inf")

    # Break-even customer volume (to cover CAC across base of customers)
    # Simplified: customers needed so total contribution >= total CAC
    # per-customer contribution at this tier; n * contribution >= n * cac -> always true if contribution>0
    # Instead: break-even volume = CAC / contribution per customer (months to recover CAC)
    breakeven_customers = None  # not meaningful per-tier; reported via payback

    return dict(
        pop=pop, tier=t["name"], seats=seats, vol=vol, scen=scen_name,
        avoided_spend=avoided_spend, selling_price=selling_price, revenue=revenue,
        direct_processing=direct_processing, infra=infra, infra_allocation=infra_allocation,
        storage=storage, bw=bw, email=email, cert=cert, proc=proc, abuse=abuse,
        support=support, compliance=compliance, support_compliance=support_compliance,
        contribution=contribution, cm_pct=cm_pct, cac=cac, payback=payback,
        nodes=nodes, min_seat_price=min_seat_price,
        total_rev=revenue * pop, total_contribution=contribution * pop,
    )


def money(x): return f"${x:,.2f}"
def pct(x): return f"{x*100:.1f}%"

# ---------------- Recalculate all scenarios ----------------
rows = []
for scen in ("base", "conservative", "optimistic"):
    for pop in (10, 50, 100, 500, 1000):
        for vol in ("low", "median", "high"):
            rows.append(model(pop, vol, scen))

print("### Model inputs")
print(f"Seats/customer: { {k: v['seats'] for k,v in TIERS.items()} }")
print(f"Support $/customer/month: { {k: v['support'] for k,v in TIERS.items()} }")
print(f"Volumes docs/customer/month: {VOLUMES}")
print(f"Avoided DocuSign spend/seat: ${DOCUSIGN_SEAT_PRICE}")
print(f"Compliance overhead: {COMPLIANCE_OVERHEAD*100:.0f}% of revenue (AGPL containment/legal ops)")
print(f"Scenarios: { {k: v for k,v in SCENARIOS.items()} }")
print()

print("### LOICI-02 vs corrected comparison at T3 median (base)")
old = model(100, "median", "base")
print(f"Avoided DocuSign spend/customer (NOT revenue): {money(old['avoided_spend'])}")
print(f"Lattice selling price/customer: {money(old['selling_price'])}")
print(f"Actual revenue/customer: {money(old['revenue'])}")
print(f"Direct processing cost/customer: {money(old['direct_processing'])}")
print(f"  infra {money(old['infra'])}, storage+backup {money(old['storage'])}, bw {money(old['bw'])},")
print(f"  email {money(old['email'])}, cert {money(old['cert'])}, processing {money(old['proc'])}, abuse {money(old['abuse'])}")
print(f"Support & compliance/customer: {money(old['support_compliance'])} (support {money(old['support'])}, compliance {money(old['compliance'])})")
print(f"Contribution margin/customer: {money(old['contribution'])} ({pct(old['cm_pct'])})")
print(f"LOICI-02 reported 'net' $1,620 = avoided_spend − old direct cost (conflated savings with revenue)")
print(f"Corrected: revenue − direct − support/compliance = {money(old['revenue'])} − {money(old['direct_processing'])} − {money(old['support_compliance'])} = {money(old['contribution'])}")
print()

print("### Base scenario: all populations x median volume")
print("| Pop | Tier | Seats | Avoided spend/cust | Selling price/cust | Revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) |")
print("|-----|------|-------|--------------------|--------------------|--------------|------------------|-------------------------|-------------------|-----|-----|--------------|")
for pop in (10, 50, 100, 500, 1000):
    r = model(pop, "median", "base")
    print(f"| {r['pop']} | {r['tier']} | {r['seats']} | {money(r['avoided_spend'])} | {money(r['selling_price'])} | {money(r['revenue'])} | {money(r['direct_processing'])} | {money(r['support_compliance'])} | {money(r['contribution'])} | {pct(r['cm_pct'])} | {money(r['cac'])} | {r['payback']:.1f} |")
print()

print("### Minimum sustainable seat price & break-even (base scenario)")
print("| Pop | Tier | Seats | Min sustainable seat price/customer/mo | Min revenue/customer/mo | Contribution at min price |")
print("|-----|------|-------|----------------------------------------|-------------------------|---------------------------|")
for pop in (10, 50, 100, 500, 1000):
    r = model(pop, "median", "base")
    print(f"| {r['pop']} | {r['tier']} | {r['seats']} | {money(r['min_seat_price'])} | {money(r['min_seat_price']*r['seats'])} | $0.00 |")
print()

print("### Scenario comparison at T3 (100 customers, median volume)")
print("| Scenario | Revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) | Min seat price |")
print("|----------|--------------|------------------|-------------------------|-------------------|-----|-----|--------------|----------------|")
for scen in ("conservative", "base", "optimistic"):
    r = model(100, "median", scen)
    print(f"| {scen} | {money(r['revenue'])} | {money(r['direct_processing'])} | {money(r['support_compliance'])} | {money(r['contribution'])} | {pct(r['cm_pct'])} | {money(r['cac'])} | {r['payback']:.1f} | {money(r['min_seat_price'])} |")
print()

print("### Contribution/customer/month by population x volume (base)")
print("| Pop | Low | Median | High |")
print("|-----|-----|--------|------|")
for pop in (10, 50, 100, 500, 1000):
    cells = [money(model(pop, v, "base")["contribution"]) for v in ("low", "median", "high")]
    print(f"| {pop} | {cells[0]} | {cells[1]} | {cells[2]} |")
print()

print("### Break-even customer volume (base, median volume)")
# Customers needed for total contribution to cover total CAC: n*contrib >= n*cac -> contrib>=cac per customer
# Report payback months instead; also show customers to recover a $50k launch CAC pool
launch_cac_pool = 50000.0
for pop in (10, 50, 100, 500, 1000):
    r = model(pop, "median", "base")
    n_for_pool = launch_cac_pool / r["contribution"] if r["contribution"] > 0 else float("inf")
    print(f"Pop {pop} ({r['tier']}): contribution {money(r['contribution'])}/cust -> {n_for_pool:.0f} customers to recover ${launch_cac_pool:,.0f} launch pool; payback {r['payback']:.1f} mo/customer")

# --- CSV output (reproducible) ---
import os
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
                f"{r['avoided_spend']:.2f}", f"{r['selling_price']:.2f}", f"{r['revenue']:.2f}",
                f"{r['direct_processing']:.2f}", f"{r['infra']:.2f}", f"{r['storage']:.2f}",
                f"{r['bw']:.2f}", f"{r['email']:.2f}", f"{r['cert']:.2f}", f"{r['proc']:.2f}",
                f"{r['abuse']:.2f}", f"{r['support']:.2f}", f"{r['compliance']:.2f}",
                f"{r['support_compliance']:.2f}", f"{r['contribution']:.2f}", f"{r['cm_pct']:.4f}",
                f"{r['cac']:.2f}", f"{r['payback']:.2f}", f"{r['min_seat_price']:.2f}",
            ])
csv_header = [
    "scenario", "population", "tier", "seats", "volume",
    "avoided_spend_usd", "selling_price_usd", "revenue_usd",
    "direct_processing_usd", "infra_usd", "storage_usd", "bandwidth_usd",
    "email_usd", "certificate_usd", "processing_usd", "abuse_usd",
    "support_usd", "compliance_usd", "support_compliance_usd",
    "contribution_usd", "contribution_pct", "cac_usd", "payback_months",
    "min_seat_price_usd",
]
with open(csv_path, "w", newline="") as f:
    f.write(",".join(csv_header) + "\n")
    for row in csv_rows:
        f.write(",".join(row) + "\n")
print(f"\nCSV output written to: {csv_path} ({len(csv_rows)} rows)")
