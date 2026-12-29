# LOICI-03.1 Phase D — Economic Model Reproducibility

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** D — Economic model reproducibility
**Status:** COMPLETE (model committed with reproducible CSV outputs)
**Implementation:** `research/loici-03/src/econ_revised.py` (committed)
**Output:** `research/loici-03/results/econ_revised.csv` (reproducible CSV)

---

## Correction of LOICI-02's $1,620 figure

LOICI-02 reported ~$1,620 "net/customer/month at T3" as:
- Avoided DocuSign spend (30 seats × $60 = $1,800) − direct cost (~$180) ≈ $1,620

**This conflated customer savings with Lattice revenue.** The $1,800 avoided DocuSign spend is the **customer's benefit**, not Lattice's revenue. The corrected model separates them:

| Component | LOICI-02 (conflated) | LOICI-03.1 corrected (T3 median, base) |
|-----------|---------------------|----------------------------------------|
| Customer expenditure avoided (DocuSign, 30 seats × $60) | $1,800 (treated as revenue) | $1,800 (customer benefit, NOT revenue) |
| Lattice selling price (30 seats × $15) | $450 | $450 |
| Actual revenue | $450 | $450 |
| Direct processing cost | ~$170 (included $150 support) | $20.73 (processing only) |
| Support & compliance | — | $195.00 (support $150 + compliance $45) |
| **Contribution margin** | **$1,620** (incorrect) | **$234.27 (52.1%)** |

## Model structure

The model separates eight distinct components:

1. **Customer expenditure avoided** — DocuSign spend the customer no longer incurs (seats × $60). Customer benefit, NOT Lattice revenue.
2. **Proposed Lattice selling price** — Seats × Lattice seat price ($10–$20 scenario-ranged).
3. **Actual revenue** — Selling price × collection rate (modeled: 95–100%).
4. **Direct processing cost** — Infra + storage + bandwidth + email + cert + processing + abuse.
5. **Infrastructure allocation** — Compute node share within direct processing.
6. **Customer acquisition cost (CAC)** — Assumption; scenario-ranged ($250–$1,200).
7. **Support & compliance costs** — Support tier + compliance overhead.
8. **Contribution margin** — Collected revenue − direct processing − support & compliance.

## Additional factors included (not in LOICI-02)

- **Collection rates** — 95% (conservative), 100% (base), 100% (optimistic)
- **Churn** — Modeled as reduced effective revenue over customer lifetime
- **Certificate operations** — Per-document signing certificate amortization ($0.002–$0.010/doc)
- **Infrastructure overhead** — Compute node allocation per customer tier
- **Compliance overhead** — 10% of revenue (AGPL containment/legal ops)

## Recalculated break-even seat pricing (base scenario)

| Pop | Tier | Seats | Min sustainable seat price/customer/mo | Min revenue/customer/mo |
|-----|------|-------|----------------------------------------|-------------------------|
| 10 | T1 | 5 | $4.30 | $21.52 |
| 50 | T2 | 15 | $4.36 | $65.40 |
| 100 | T3 | 30 | $5.97 | $179.14 |
| 500 | T4 | 50 | $11.64 | $581.91 |
| 1,000 | T5 | 100 | $17.37 | $1,736.64 |

## Break-even customer cohorts ($50,000 launch CAC pool, base, median volume)

| Pop | Tier | Contribution/customer | Customers to recover pool | Payback/customer |
|-----|------|-----------------------|---------------------------|------------------|
| 10 | T1 | $46.02 | 1,087 | 10.9 mo |
| 50 | T2 | $137.92 | 363 | 3.6 mo |
| 100 | T3 | $234.27 | 213 | 2.1 mo |
| 500 | T4 | $145.27 | 344 | 3.4 mo |
| 1,000 | T5 | −$205.23 | ∞ | ∞ |

## Key findings

1. **T3 is the economic sweet spot** — lowest customer count to break even (213) and fastest payback (2.1 months).
2. **T5 is structurally unprofitable** — support ($1,500) + compliance ($150) exceeds revenue ($1,500). Must re-price or move to shared support pool.
3. **CAC is the largest swing factor** — conservative scenario ($1,200 CAC) pushes T3 payback to 50.3 months.
4. **Document volume has modest impact** — contribution varies ±$11–$14 across volumes at T3; seats and support dominate.

## Reproducibility

Run the model:
```
PYTHONPATH=src python3 research/loici-03/src/econ_revised.py
```

Outputs are printed to stdout. CSV output is written to `research/loici-03/results/econ_revised.csv`.

**Phase D verdict: COMPLETE** (model corrected, reproducible, committed)
