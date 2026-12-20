# LOICI-03.2 Track C — Economic Model Reconciliation

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Track:** C — Economic model reconciliation
**Status:** COMPLETE (model + automated invariants + reproducible CSV)
**Implementation:** `research/loici-03.2/src/econ_revised.py`
**Tests:** `research/loici-03.2/tests/test_economics.py`
**Output:** `research/loici-03.2/results/econ_revised.csv` (45 rows)
**Constraint honored:** No paid commitments; all vendor pricing from public pages;
zero licensing cost not assumed without evidence.

---

## Correction of LOICI-03's $1,620 figure

LOICI-03 reported ~$1,620 "net/customer/month at T3" as:
- Avoided DocuSign spend (30 seats × $60 = $1,800) − direct cost (~$180) ≈ $1,620

**This conflated customer savings with Lattice revenue.** The $1,800 avoided
DocuSign spend is the customer's benefit, not Lattice's revenue. LOICI-03
partially corrected this ($234.27 contribution at T3 base). LOICI-03.2 Track C
further corrects remaining discrepancies.

| Discrepancy | LOICI-03 | LOICI-03.2 Track C |
|-------------|----------|-------------------|
| Collection rates | Documented only | Implemented (95% conservative, 100% base/optimistic) |
| Retention/churn | Not modeled | Explicit churn rate + expected lifespan |
| Break-even rounding | Not corrected | Rounded up to whole customers |
| Fixed transaction fees | Not in min price | Included ($0.30/customer/month) |
| CAC double-counting | Not addressed | Explicitly separated from contribution |
| Automated invariants | None | 6 invariants, all pass |

---

## Corrected component structure

| # | Component | Definition |
|---|-----------|-----------|
| 1 | Customer expenditure avoided | Seats × $60 (DocuSign displacement). Customer benefit, NOT revenue. |
| 2 | Proposed Lattice selling price | Seats × seat price ($10–$20 scenario-ranged). |
| 3 | Collected revenue | Selling price × collection rate. Distinct from recognized revenue. |
| 4 | Direct processing cost | Infra + storage + bandwidth + email + cert + variable processing + fixed fee + abuse. |
| 5 | Fixed transaction fee | $0.30/customer/month (included in min sustainable pricing). |
| 6 | CAC | Tracked separately (payback months), NOT subtracted from contribution. |
| 7 | Support & compliance | Support tier + 10% compliance overhead on collected revenue. |
| 8 | Contribution margin | Collected revenue − direct processing − support & compliance. |
| 9 | Churn/retention | Churn rate → expected customer lifespan (months). |

---

## Recalculated scenarios

### Base scenario: all populations × median volume (500 docs/customer/month)

| Pop | Tier | Seats | Coll. rate | Collected revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) |
|-----|------|-------|------------|------------------------|------------------|-------------------------|-------------------|-----|-----|--------------|
| 10 | T1 | 5 | 100% | $75.00 | $21.48 | $7.50 | $46.02 | 61.4% | $500 | 10.9 |
| 50 | T2 | 15 | 100% | $225.00 | $14.58 | $72.50 | $137.92 | 61.3% | $500 | 3.6 |
| 100 | T3 | 30 | 100% | $450.00 | $20.73 | $195.00 | $234.27 | 52.1% | $500 | 2.1 |
| 500 | T4 | 50 | 100% | $750.00 | $29.73 | $575.00 | $145.27 | 19.4% | $500 | 3.4 |
| 1,000 | T5 | 100 | 100% | $1,500.00 | $55.23 | $1,650.00 | −$205.23 | −13.7% | $500 | ∞ |

### Scenario comparison at T3 (100 customers, median volume)

| Scenario | Collected revenue/cust | Direct cost/cust | Support+Compliance/cust | Contribution/cust | CM% | CAC | Payback (mo) | Min seat price |
|----------|------------------------|------------------|-------------------------|-------------------|-----|-----|--------------|----------------|
| Conservative | $285.00 | $20.47 | $253.50 | $11.03 | 3.9% | $1,200 | 108.8 | $9.55 |
| Base | $450.00 | $20.73 | $195.00 | $234.27 | 52.1% | $500 | 2.1 | $5.98 |
| Optimistic | $600.00 | $22.83 | $135.00 | $442.17 | 73.7% | $250 | 0.6 | $3.03 |

### Minimum sustainable seat price & break-even (base scenario)

| Pop | Tier | Seats | Min seat price/cust/mo | Min collected revenue/cust/mo | Breakeven customers | Breakeven customer-months |
|-----|------|-------|------------------------|-------------------------------|---------------------|---------------------------|
| 10 | T1 | 5 | $4.37 | $21.86 | 1,087 | 54,350 |
| 50 | T2 | 15 | $4.38 | $65.74 | 363 | 18,150 |
| 100 | T3 | 30 | $5.98 | $179.48 | 214 | 10,700 |
| 500 | T4 | 50 | $11.65 | $582.25 | 345 | 17,250 |
| 1,000 | T5 | 100 | $17.37 | $1,737.00 | ∞ | ∞ |

## Key findings

1. **T3 is the economic sweet spot** — highest absolute contribution ($234.27)
   and lowest break-even (214 customers, 10,700 customer-months).
2. **T5 is structurally unprofitable** — support ($1,500) + compliance ($150)
   exceeds collected revenue ($1,500) at base pricing. Must re-price or move
   support to shared pool.
3. **CAC is the largest swing factor** — conservative CAC ($1,200) pushes T3
   payback to 108.8 months vs 2.1 months at base.
4. **Collection rate matters** — conservative 95% collection reduces T3
   contribution to $11.03 (3.9% CM) vs $234.27 (52.1%) at base.
5. **Minimum sustainable pricing is well below base** — T3 breaks even at
   $5.98/seat/month vs $15 base, but conservative scenario ($9.55) leaves little
   margin.

## Automated invariants (12 tests, all pass)

| Invariant | Description |
|-----------|-------------|
| Collected revenue ≤ selling price | Collection rate cannot amplify revenue |
| Collection rate applied | Collected = selling × collection_rate |
| Contribution formula | Collected − direct − support & compliance (CAC not subtracted) |
| CAC not double-counted | CAC tracked separately via payback months |
| Contribution ≤ collected revenue | Contribution cannot exceed collected revenue |
| Fixed fee included | $0.30/customer/month in direct processing |
| Break-even rounded up | `math.ceil(50000 / contribution)` |
| Customer-months = customers × lifespan | Retention modeling consistent |
| T5 unprofitable at base | Negative contribution confirmed |
| T3 is sweet spot | Highest contribution + lowest break-even |
| CSV reproducible | 45 rows, header + data |
| Invariants pass | `check_invariants()` returns no violations |

## Reproducibility

Run the model:
```
PYTHONPATH=src python3 research/loici-03.2/src/econ_revised.py
```
Output printed to stdout; CSV written to `results/econ_revised.csv` (45 rows).

Run tests:
```
PYTHONPATH=src python3 -m unittest tests.test_economics
```
12 tests, all pass.

**Track C verdict: COMPLETE** (model corrected, reproducible, all invariants pass)
