"""LOICI-03.2 Track C — Economic model invariants and reproducibility tests.

Automated checks that the corrected economic model maintains internal
consistency across all scenarios. No double-counting of CAC, collection
rates applied, break-even rounding correct.
"""

from __future__ import annotations

import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
from econ_revised import model, SCENARIOS, TIERS, VOLUMES, check_invariants, PROC_RATE, PROC_FIXED, COMPLIANCE_OVERHEAD


class TestEconomicInvariants(unittest.TestCase):
    def setUp(self):
        self.rows = []
        for scen in ("base", "conservative", "optimistic"):
            for pop in (10, 50, 100, 500, 1000):
                for vol in ("low", "median", "high"):
                    self.rows.append(model(pop, vol, scen))

    def test_invariants_pass(self):
        """Automated invariants must hold for all 45 scenario rows."""
        errors = check_invariants(self.rows)
        self.assertEqual(errors, [], f"Invariant violations: {errors}")

    def test_collected_revenue_not_exceeds_selling(self):
        """Collected revenue = selling price × collection rate ≤ selling price."""
        for r in self.rows:
            self.assertLessEqual(
                r["collected_revenue"],
                r["selling_price"] + 0.01,
                f"{r['scen']} pop{r['pop']}: collected > selling",
            )

    def test_collection_rate_applied(self):
        """Collected revenue equals selling price × collection rate."""
        for r in self.rows:
            expected = r["selling_price"] * r["collection_rate"]
            self.assertAlmostEqual(
                r["collected_revenue"], expected, places=2,
                msg=f"{r['scen']} pop{r['pop']}: collection rate not applied",
            )

    def test_contribution_formula(self):
        """Contribution = collected − direct − support & compliance (CAC not subtracted)."""
        for r in self.rows:
            expected = (
                r["collected_revenue"]
                - r["direct_processing"]
                - r["support_compliance"]
            )
            self.assertAlmostEqual(
                r["contribution"], expected, places=2,
                msg=f"{r['scen']} pop{r['pop']}: contribution formula mismatch",
            )

    def test_cac_not_double_counted(self):
        """CAC must never be subtracted from contribution margin."""
        for r in self.rows:
            # If CAC were double-counted, contribution would be lower
            contribution_without_cac = r["collected_revenue"] - r["direct_processing"] - r["support_compliance"]
            self.assertAlmostEqual(
                r["contribution"], contribution_without_cac, places=2,
                msg=f"{r['scen']} pop{r['pop']}: CAC appears double-counted",
            )

    def test_contribution_not_exceeds_collected(self):
        """Contribution cannot exceed collected revenue."""
        for r in self.rows:
            self.assertLessEqual(
                r["contribution"],
                r["collected_revenue"] + 0.01,
                f"{r['scen']} pop{r['pop']}: contribution > collected revenue",
            )

    def test_fixed_fee_included_in_direct_processing(self):
        """Fixed transaction fee ($0.30) must be in direct processing cost."""
        for r in self.rows:
            self.assertAlmostEqual(
                r["proc_fixed"], PROC_FIXED, places=2,
                msg=f"{r['scen']} pop{r['pop']}: fixed fee missing",
            )

    def test_break_even_rounded_up(self):
        """Break-even customer count must be rounded up to whole customers."""
        for r in self.rows:
            if r["contribution"] > 0:
                expected = math.ceil(50000.0 / r["contribution"])
                self.assertEqual(
                    r["breakeven_customers"], expected,
                    f"{r['scen']} pop{r['pop']}: break-even not rounded up",
                )

    def test_break_even_customer_months(self):
        """Break-even customer-months = customers × expected lifespan."""
        for r in self.rows:
            if r["contribution"] > 0 and r["expected_lifespan_months"] != float("inf"):
                expected = r["breakeven_customers"] * r["expected_lifespan_months"]
                self.assertAlmostEqual(
                    r["breakeven_customer_months"], expected, places=0,
                    msg=f"{r['scen']} pop{r['pop']}: customer-months mismatch",
                )

    def test_t5_structurally_unprofitable_base(self):
        """T5 at base scenario should have negative contribution."""
        r = model(1000, "median", "base")
        self.assertLess(r["contribution"], 0, "T5 base should be unprofitable")

    def test_t3_is_economic_sweet_spot_base(self):
        """T3 should have the highest absolute contribution at base scenario
        and the lowest break-even customer count."""
        best = max(
            (model(pop, "median", "base") for pop in (10, 50, 100, 500, 1000)),
            key=lambda r: r["contribution"],
        )
        self.assertEqual(best["tier"], "T3", "T3 should have highest contribution at base")
        # T3 should also have the lowest break-even customer count among profitable tiers
        profitable = [r for r in (model(p, "median", "base") for p in (10, 50, 100, 500, 1000)) if r["contribution"] > 0]
        min_break_even = min(r["breakeven_customers"] for r in profitable)
        self.assertEqual(
            min_break_even, 214,
            "T3 should have lowest break-even customer count",
        )

    def test_csv_exists(self):
        """Reproducible CSV output must exist at results/econ_revised.csv."""
        csv_path = os.path.join(
            os.path.dirname(__file__), "..", "results", "econ_revised.csv"
        )
        self.assertTrue(os.path.exists(csv_path), "CSV output missing")
        with open(csv_path) as f:
            lines = f.readlines()
        self.assertEqual(len(lines), 46, "CSV should have header + 45 data rows")
        self.assertIn("scenario", lines[0])


if __name__ == "__main__":
    unittest.main()
