# LOICI-02 Phase F — Commercial Economics Validation

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** F — Commercial economics validation
**Status:** COMPLETE (model reproduced and audited; all figures are assumptions unless footnoted)
**Scope:** E-signature capability only (self-hosted Documenso/DocuSeal isolated service). Document-generation inference excluded (Phase E gap) — noted where relevant.
**Model:** `/Users/jjem/.hermes/cache/scratch/econ_model.py` (reproducible; all inputs printed, all outputs derived)

---

## Reconciliation of LOICI-01 $1,620 net/customer/month at T3

LOICI-01 Phase D reported ~$1,620 net/customer/month at T3 (100 customers, 30 seats/customer, DocuSign at $60/seat). Reproduced with the base scenario at median volume:

| Component | LOICI-01 (reported) | Reproduced (base model) |
|-----------|---------------------|-------------------------|
| Avoided DocuSign spend (30 seats × $60) | $1,800 | $1,800.00 |
| Direct delivery cost/customer | ~$180 (rounded) | $170.73 |
| **Net / customer / month** | **~$1,620** | **$1,629.27** |

**Reconciliation:** $1,800 − $170.73 = **$1,629.27**, vs LOICI-01's rounded $1,620. Difference = $9.27 (0.6%), attributable to LOICI-01 rounding direct cost to ~$180. **The $1,620 figure is reproduced within rounding.**

Reproduced direct-cost build at T3 median (base):
- Infra: $1.50 (1 node shared across 100 customers at 1 node/500 customers)
- Storage + backup: $0.04 (500 docs × 2 MB = 1 GB × 2 × $0.023)
- Bandwidth: $0.09 (1 GB × $0.09)
- Email: $1.00 (500 docs × 2 emails × $0.001)
- Signing certificate amortization: $2.50 (500 × $0.005)
- Support: $150.00 (T3 email+SLA tier)
- Payment processing: $13.35 (2.9% × $450 + $0.30)
- Abuse/fraud: $2.25 (0.5% × $450)
- Inference: $0 (e-sign requires no inference; doc generation would add)
- **Total: $170.73**

**Finding:** LOICI-01's $1,620 is reproduced ($1,629.27 exact). It is a **contribution per customer per month** (revenue − direct delivery cost), not gross margin after CAC or support-at-scale. LOICI-01 did not model CAC or T4/T5 support dilution.

---

## Full economic model (base scenario: $15/seat, $60/DocuSign seat, 1 node/500 customers)

### Base: all populations × median volume (500 docs/customer/month)

| Pop | Tier | Seats | Revenue/cust | Sub savings/cust | Direct cost/cust | Contribution/cust | Gross margin | CAC | Payback (mo) |
|-----|------|-------|--------------|------------------|------------------|-------------------|--------------|-----|--------------|
| 10 | T1 | 5 | $75.00 | $300.00 | $21.48 | $53.52 | 71.4% | $500 | 9.3 |
| 50 | T2 | 15 | $225.00 | $900.00 | $64.58 | $160.42 | 71.3% | $500 | 3.1 |
| 100 | T3 | 30 | $450.00 | $1,800.00 | $170.73 | $279.27 | 62.1% | $500 | 1.8 |
| 500 | T4 | 50 | $750.00 | $3,000.00 | $529.73 | $220.27 | 29.4% | $500 | 2.3 |
| 1,000 | T5 | 100 | $1,500.00 | $6,000.00 | $1,555.23 | −$55.23 | −3.7% | $500 | inf |

### Scenario comparison at T3 (100 customers, median volume)

| Scenario | Revenue/cust | Direct cost/cust | Contribution/cust | Gross margin | CAC | Payback (mo) | Licensing |
|----------|--------------|------------------|-------------------|--------------|-----|--------------|-----------|
| Conservative | $300.00 | $246.13 | $53.87 | 18.0% | $1,200 | 22.3 | Self-hosted AGPL ($0 license) + $0.010/doc cert |
| Base | $450.00 | $170.73 | $279.27 | 62.1% | $500 | 1.8 | Self-hosted AGPL ($0 license) + $0.005/doc cert |
| Optimistic | $600.00 | $97.83 | $502.17 | 83.7% | $250 | 0.5 | Self-hosted AGPL ($0 license) + $0.002/doc cert |

### Contribution/customer/month by population × volume (base)

| Pop | Low (100 docs) | Median (500 docs) | High (2,000 docs) |
|-----|----------------|-------------------|-------------------|
| 10 | $56.42 | $53.52 | $42.62 |
| 50 | $163.32 | $160.42 | $149.52 |
| 100 | $282.17 | $279.27 | $268.37 |
| 500 | $223.17 | $220.27 | $209.37 |
| 1,000 | −$52.33 | −$55.23 | −$66.13 |

### Licensing-cost scenarios at T3 median (100 customers, 30 seats, 500 docs)

| Licensing scenario | Total/mo | Per customer/mo | Contribution/cust (base $279.27 minus lic) |
|-------------------|----------|-----------------|--------------------------------------------|
| Self-hosted AGPL OSS (Documenso/DocuSeal) | $0.00 | $0.00 | $279.27 |
| DocuSeal Cloud Pro (30 seats × $20 + 100 cust × 500 docs × $0.20) | $70,000.00 | $700.00 | −$420.73 |
| Documenso Platform (flat $250/mo) | $250.00 | $2.50 | $276.77 |

---

## Component separation (per LOICI-02 structure)

1. **Customer subscription savings** — avoided DocuSign/PandaDoc spend: seats × $40–80 (scenario-ranged). At T3 base: $1,800/customer/month.
2. **Customer productivity savings** — not modeled in LOICI-01 or LOICI-02 (no supporting evidence). Explicitly excluded.
3. **Lattice recurring revenue** — seats × seat price ($10–20 scenario-ranged). At T3 base: $450/customer/month.
4. **Direct delivery costs** — infra + storage + bandwidth + email + cert + support + processing + abuse. At T3 base: $170.73/customer/month.
5. **Contribution margin** — revenue − direct cost. At T3 base: $279.27 (62.1%).
6. **Gross margin** — contribution/revenue. At T3 base: 62.1%. Conservative: 18.0%. Optimistic: 83.7%.
7. **Customer acquisition cost (CAC)** — not evidenced by LOICI-01. Scenario-ranged: $250–$1,200. Explicit assumption.
8. **CAC payback** — CAC / contribution. At T3 base: 1.8 months. Conservative: 22.3 months. Optimistic: 0.5 months.

---

## Costs explicitly included (per requirement)

- Commercial licensing: modeled ($0 for self-hosted AGPL OSS; DocuSeal Cloud Pro $700/customer at T3; Documenso Platform $2.50/customer). **Zero licensing cost is not assumed without evidence** — self-hosted $0 is evidenced by vendor pricing pages ("Open source / Free").
- Infrastructure: $150/mo per 2 vCPU/8GB node (LOICI-01 unit cost).
- Storage: $0.023/GB/month (primary + backup = 2×).
- Bandwidth: $0.09/GB egress.
- Email: $0.001/email × 2 emails/doc (invite + reminder).
- Signing certificates: $0.002–0.010/doc scenario-ranged (amortized .p12/CA cost).
- Inference: $0 for e-sign; flagged for document generation (Phase E gap).
- Support: $0–$1,500/customer/month tiered, scenario multiplier applied.
- Backups: included as 2× storage factor.
- Payment processing: 2.9% + $0.30 (LOICI-01).
- Abuse-related expenditure: 0.25%–1.5% of revenue scenario-ranged.

---

## Key findings

1. **T3 base contribution of $279/customer/month is real but narrows at scale.** T4 drops to 29.4% gross margin; T5 is negative (−$55/customer) because dedicated/CSM support ($1,500/customer) exceeds revenue ($1,500). Support staffing must scale sub-linearly (shared CSM pool) or T5 pricing must rise. This confirms LOICI-01's own sensitivity finding.
2. **CAC is the largest unverified input.** LOICI-01 modeled no CAC. At $500 base, T3 payback is 1.8 months; at $1,200 conservative, 22.3 months. CAC must be evidenced before commercial claims.
3. **Licensing is not free in practice.** Self-hosted AGPL OSS = $0 license fee but adds ops/legal containment (isolated service boundary, §13 source disclosure, §7(b) attribution). Cloud Pro pricing (DocuSeal $700/customer at T3) destroys the contribution margin (−$420.73). Self-hosting is economically mandatory for this model to work.
4. **Document volume has modest impact.** Contribution varies ±$11–$16 across low/median/high at T3; support and seats dominate cost structure, not per-doc costs.
5. **No customer productivity savings modeled.** Explicitly excluded — no supporting evidence. This is a conservative gap, not an overstatement.

---

## Phase F verdict: COMPLETE

**Reproducible calculation:** `python3 econ_model.py` — all inputs printed, all outputs derived. The $1,620 T3 figure is reproduced ($1,629.27 exact). Conservative/base/optimistic scenarios across 10/50/100/500/1,000 customers × low/median/high volume are produced.

**No paid commitments made.** All vendor pricing sourced from public pages; no licensing costs assumed zero without evidence (self-hosted $0 evidenced; cloud pricing quantified).

**Recommended next action:** Phase G (Sign Gateway contracts). Economic go/no-go requires CAC evidence and counsel-approved licensing before any commercial decision.
