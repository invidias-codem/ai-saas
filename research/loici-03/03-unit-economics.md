# LOICI-03 Phase E — Revised Unit Economics

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** E — Commercial economics reconciliation
**Status:** COMPLETE (model corrected and recalculated)
**Model:** `/Users/jjem/.hermes/cache/scratch/econ_revised.py` (reproducible; all inputs explicit, all outputs derived)
**Constraint honored:** No paid commitments; all vendor pricing from public pages; zero licensing cost not assumed without evidence.

---

## Correction of LOICI-02's $1,620 figure

LOICI-02 reported ~$1,620 "net/customer/month at T3" as:
- Avoided DocuSign spend (30 seats × $60 = $1,800) − direct cost (~$180) ≈ $1,620

**This conflated customer savings with Lattice revenue.** The $1,800 avoided DocuSign spend is the **customer's benefit**, not Lattice's revenue. Lattice's actual revenue is the selling price it charges. The corrected model separates them:

| Component | LOICI-02 (conflated) | LOICI-03 corrected (T3 median, base) |
|-----------|---------------------|--------------------------------------|
| Customer expenditure avoided (DocuSign, 30 seats × $60) | $1,800 (treated as revenue) | $1,800 (customer benefit, NOT revenue) |
| Lattice selling price (30 seats × $15) | $450 | $450 |
| Actual revenue | $450 | $450 |
| Direct processing cost | ~$170 (included $150 support) | $20.73 (processing only) |
| Support & compliance | — | $195.00 (support $150 + compliance $45) |
| **Contribution margin** | **$1,620** (incorrect) | **$234.27 (52.1%)** |

**Finding:** The $1,620 figure is not a contribution margin. It is (customer savings − Lattice's cost), which overstates Lattice's economics by treating the customer's avoided spend as Lattice revenue. Corrected T3 contribution margin is $234.27/customer/month (52.1%).

**Additional correction:** LOICI-02 omitted compliance overhead. LOICI-03 adds a 10% compliance/AGPL-containment overhead ($45/customer at T3), consistent with LOICI-02 Phase B's finding that AGPL self-hosting adds ops/legal containment cost.

---

## Component definitions (corrected structure)

| # | Component | Definition | Source |
|---|-----------|-----------|--------|
| 1 | Customer expenditure avoided | DocuSign spend the customer no longer incurs (seats × $60) | Customer benefit, not Lattice revenue |
| 2 | Proposed Lattice selling price | Seats × Lattice seat price ($10–20 scenario-ranged) | What Lattice charges |
| 3 | Actual revenue | Selling price × collection rate (assumed 100%) | = selling price in this model |
| 4 | Direct processing cost | Infra + storage + bandwidth + email + cert + processing + abuse | Per-customer/month |
| 5 | Infrastructure allocation | Compute node share within direct processing | 1 node / N customers |
| 6 | Customer acquisition cost (CAC) | Assumption; not evidenced by LOICI-01/02 | $250–$1,200 scenario-ranged |
| 7 | Support & compliance costs | Support tier + 10% compliance overhead (AGPL containment) | Per-customer/month |
| 8 | Contribution margin | Actual revenue − direct processing − support & compliance | Per-customer/month |

---

## Recalculated scenarios

### Base scenario: all populations × median volume (500 docs/customer/month)

| Pop | Tier | Seats | Avoided spend/cust | Selling price/cust | Revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) |
|-----|------|-------|--------------------|--------------------|--------------|------------------|-------------------------|-------------------|-----|-----|--------------|
| 10 | T1 | 5 | $300.00 | $75.00 | $75.00 | $21.48 | $7.50 | $46.02 | 61.4% | $500 | 10.9 |
| 50 | T2 | 15 | $900.00 | $225.00 | $225.00 | $14.58 | $72.50 | $137.92 | 61.3% | $500 | 3.6 |
| 100 | T3 | 30 | $1,800.00 | $450.00 | $450.00 | $20.73 | $195.00 | $234.27 | 52.1% | $500 | 2.1 |
| 500 | T4 | 50 | $3,000.00 | $750.00 | $750.00 | $29.73 | $575.00 | $145.27 | 19.4% | $500 | 3.4 |
| 1,000 | T5 | 100 | $6,000.00 | $1,500.00 | $1,500.00 | $55.23 | $1,650.00 | −$205.23 | −13.7% | $500 | inf |

### Scenario comparison at T3 (100 customers, median volume)

| Scenario | Revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) | Min seat price |
|----------|--------------|------------------|-------------------------|-------------------|-----|-----|--------------|----------------|
| Conservative | $300.00 | $21.13 | $255.00 | $23.87 | 8.0% | $1,200 | 50.3 | $9.06 |
| Base | $450.00 | $20.73 | $195.00 | $234.27 | 52.1% | $500 | 2.1 | $5.97 |
| Optimistic | $600.00 | $22.83 | $135.00 | $442.17 | 73.7% | $250 | 0.6 | $3.02 |

### Contribution/customer/month by population × volume (base)

| Pop | Low (100 docs) | Median (500 docs) | High (2,000 docs) |
|-----|----------------|-------------------|-------------------|
| 10 | $48.92 | $46.02 | $35.12 |
| 50 | $140.82 | $137.92 | $127.02 |
| 100 | $237.17 | $234.27 | $223.37 |
| 500 | $148.17 | $145.27 | $134.37 |
| 1,000 | −$202.33 | −$205.23 | −$216.13 |

### Direct processing cost build (T3 median, base)

| Component | Cost/customer/month |
|-----------|--------------------|
| Infrastructure (1 node / 500 customers) | $1.50 |
| Storage + backup (500 docs × 2 MB × 2 × $0.023/GB) | $0.04 |
| Bandwidth (1 GB × $0.09) | $0.09 |
| Email (500 docs × 2 emails × $0.001) | $1.00 |
| Signing certificate amortization (500 × $0.005) | $2.50 |
| Payment processing (2.9% × $450 + $0.30) | $13.35 |
| Abuse/fraud (0.5% × $450) | $2.25 |
| Inference | $0.00 |
| **Direct processing total** | **$20.73** |
| Support (T3 Email+SLA) | $150.00 |
| Compliance overhead (10% × $450 revenue) | $45.00 |
| **Support & compliance total** | **$195.00** |

---

## Minimum sustainable pricing & break-even volume (conservative assumptions)

### Minimum sustainable seat price (contribution = $0)

| Pop | Tier | Seats | Min sustainable seat price/customer/month | Min revenue/customer/month |
|-----|------|-------|-------------------------------------------|----------------------------|
| 10 | T1 | 5 | $4.30 | $21.52 |
| 50 | T2 | 15 | $4.36 | $65.40 |
| 100 | T3 | 30 | $5.97 | $179.14 |
| 500 | T4 | 50 | $11.64 | $581.91 |
| 1,000 | T5 | 100 | $17.37 | $1,736.64 |

**Derivation:** minimum price where revenue × (1 − processing − abuse − compliance) = non-processing costs + support. Below this price, contribution is negative.

### Break-even customer volume (recover $50,000 launch CAC pool, base, median volume)

| Pop | Tier | Contribution/customer | Customers to recover $50k pool | Payback/customer |
|-----|------|-----------------------|-------------------------------|------------------|
| 10 | T1 | $46.02 | 1,087 | 10.9 mo |
| 50 | T2 | $137.92 | 363 | 3.6 mo |
| 100 | T3 | $234.27 | 213 | 2.1 mo |
| 500 | T4 | $145.27 | 344 | 3.4 mo |
| 1,000 | T5 | −$205.23 | ∞ | ∞ |

**Finding:** T3 is the sweet spot — lowest customer count to break even (213) and fastest payback (2.1 months). T5 is structurally unprofitable under current support pricing ($1,500/customer ≥ $1,500 revenue) and must be re-priced or support must move to a shared pool.

### Conservative scenario risk

At conservative pricing ($10/seat, $1,200 CAC, higher abuse/support), T3 CM drops to 8.0% and payback to 50.3 months. **CAC and pricing are the swing factors** — neither is evidenced by LOICI-01/02.

---

## Key findings

1. **Customer avoided spend ≠ Lattice revenue.** The $1,800/customer DocuSign displacement is the customer's savings; Lattice revenue is capped at the selling price ($450 at T3 base).
2. **Support & compliance dominate at scale.** T5 contribution is negative (−$205.23) because support ($1,500) + compliance ($150) exceeds revenue ($1,500). Confirms LOIC-01's support-sensitivity finding with a corrected margin.
3. **Compliance overhead is real.** 10% AGPL containment/legal ops ($45/customer at T3) reduces margin; omitting it (as LOICI-02 did) overstates profitability.
4. **T3 is the economic sweet spot.** 213 customers to break even on a $50k launch pool; 2.1-month payback at base pricing.
5. **Minimum sustainable pricing is well below base.** T3 breaks even at $5.97/seat/month vs. $15 base — room to price competitively, but conservative scenario ($9.06 min) leaves little margin.
6. **Document volume has modest impact.** Contribution varies ±$11–$14 across volumes at T3; seats and support dominate, not per-doc costs.

---

## Caveats (assumptions, not evidence)

- CAC ($250–$1,200) is not evidenced by LOICI-01/02 — must be validated before commercial claims.
- Collection rate assumed 100%; bad debt not modeled.
- Compliance overhead (10%) is an engineering estimate, not a vendor quote.
- Direct processing uses LOICI-02 unit costs ($150/node, $0.023/GB, $0.09/GB, $0.001/email) — public list prices, not negotiated rates.
- No customer productivity savings modeled (no supporting evidence).

**Recommended next action:** Phase F — synthetic end-to-end demonstration of the full document → sign → evidence flow.
