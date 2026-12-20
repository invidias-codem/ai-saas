"""Weaver Documents tests — LOICI-03.2 Track B.

Tests format interoperability, security, digest integrity, and resource
consumption for DOCX and PDF generators. All synthetic business documents.
"""

from __future__ import annotations

import hashlib
import io
import time
import unittest
import zipfile

from documents.docx_generator import DocxGenerator
from documents.pdf_generator import PdfGenerator


class TestDocxGenerator(unittest.TestCase):
    def setUp(self):
        self.gen = DocxGenerator()

    def test_agreement_generation(self):
        data, digest = self.gen.generate_agreement(
            "Services Agreement",
            [{"name": "Acme Corp", "role": "Licensee"}, {"name": "Supplier LLC", "role": "Licensor"}],
            ["Term: 12 months", "Payment: net 30"],
            "2026-01-01",
            "t1",
        )
        self.assertTrue(self.gen.validate_docx(data), "Invalid agreement DOCX")
        self.assertEqual(len(digest), 64, "Digest must be SHA-256 hex")

    def test_invoice_generation(self):
        data, digest = self.gen.generate_invoice(
            "INV-001",
            "Vendor Corp",
            "Customer Corp",
            [{"description": "Consulting", "qty": 10, "unit_price": 150, "amount": 1500}],
            1500.00,
            "t1",
        )
        self.assertTrue(self.gen.validate_docx(data), "Invalid invoice DOCX")

    def test_report_generation(self):
        data, digest = self.gen.generate_report(
            "Quarterly Report",
            [{"title": "Summary", "content": "Q4 results exceed targets."}],
            "t1",
        )
        self.assertTrue(self.gen.validate_docx(data), "Invalid report DOCX")

    def test_proposal_generation(self):
        data, digest = self.gen.generate_proposal(
            "Cloud Migration Proposal",
            "Client Inc",
            "Migrate workloads to cloud",
            [{"item": "Migration", "description": "Full migration", "price": 50000}],
            "8 weeks",
            "t1",
        )
        self.assertTrue(self.gen.validate_docx(data), "Invalid proposal DOCX")

    def test_document_digest_integrity(self):
        data1, digest1 = self.gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        data2, digest2 = self.gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        # Same SHA-256 algorithm, deterministic algorithm
        self.assertEqual(hashlib.sha256(data1).hexdigest(), digest1)
        self.assertEqual(hashlib.sha256(data2).hexdigest(), digest2)

    def test_digest_changes_on_content_mutation(self):
        data1, digest1 = self.gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        data2, digest2 = self.gen.generate_agreement(
            "Agreement Modified",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        self.assertNotEqual(digest1, digest2, "Digest must change on content mutation")

    def test_untrusted_input_escaping(self):
        """XML/HTML injection in document content must be neutralized."""
        data, _ = self.gen.generate_agreement(
            "<script>alert('xss')</script>",
            [{"name": "<b>Evil</b>", "role": "Licensor"}],
            ["Term: <i>12 months</i>"],
            "2026-01-01",
            "t1",
        )
        # DOCX is a ZIP; extract document.xml and check raw markup is escaped
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            doc_xml = z.read("word/document.xml").decode("utf-8")
        self.assertNotIn("<script>", doc_xml, "Raw script tag must not appear")
        self.assertNotIn("<b>", doc_xml, "Raw bold tag must not appear")
        # Content should still be present (escaped)
        self.assertIn("alert", doc_xml, "Content should be preserved (escaped)")


class TestPdfGenerator(unittest.TestCase):
    def setUp(self):
        self.gen = PdfGenerator()

    def test_agreement_generation(self):
        data, digest = self.gen.generate_agreement(
            "Services Agreement",
            [{"name": "Acme Corp", "role": "Licensee"}, {"name": "Supplier LLC", "role": "Licensor"}],
            ["Term: 12 months", "Payment: net 30"],
            "2026-01-01",
            "t1",
        )
        self.assertTrue(self.gen.validate_pdf(data), "Invalid agreement PDF")
        self.assertEqual(len(digest), 64, "Digest must be SHA-256 hex")

    def test_invoice_generation(self):
        data, digest = self.gen.generate_invoice(
            "INV-001",
            "Vendor Corp",
            "Customer Corp",
            [{"description": "Consulting", "qty": 10, "unit_price": 150, "amount": 1500}],
            1500.00,
            "t1",
        )
        self.assertTrue(self.gen.validate_pdf(data), "Invalid invoice PDF")

    def test_report_generation(self):
        data, digest = self.gen.generate_report(
            "Quarterly Report",
            [{"title": "Summary", "content": "Q4 results exceed targets."}],
            "t1",
        )
        self.assertTrue(self.gen.validate_pdf(data), "Invalid report PDF")

    def test_proposal_generation(self):
        data, digest = self.gen.generate_proposal(
            "Cloud Migration Proposal",
            "Client Inc",
            "Migrate workloads to cloud",
            [{"item": "Migration", "description": "Full migration", "price": 50000}],
            "8 weeks",
            "t1",
        )
        self.assertTrue(self.gen.validate_pdf(data), "Invalid proposal PDF")

    def test_document_digest_integrity(self):
        data1, digest1 = self.gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        self.assertEqual(hashlib.sha256(data1).hexdigest(), digest1)

    def test_digest_changes_on_content_mutation(self):
        data1, digest1 = self.gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        data2, digest2 = self.gen.generate_agreement(
            "Agreement Modified",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        self.assertNotEqual(digest1, digest2, "Digest must change on content mutation")


class TestDocumentBenchmarks(unittest.TestCase):
    """Resource consumption benchmarks for document generation."""

    def setUp(self):
        self.docx_gen = DocxGenerator()
        self.pdf_gen = PdfGenerator()

    def test_docx_generation_latency(self):
        """DOCX generation should complete within 500ms for simple documents."""
        start = time.time()
        for _ in range(10):
            self.docx_gen.generate_agreement(
                "Agreement",
                [{"name": "A", "role": "B"}],
                ["Term: 12 months"],
                "2026-01-01",
                "t1",
            )
        elapsed = time.time() - start
        avg_ms = (elapsed / 10) * 1000
        self.assertLess(avg_ms, 500, f"DOCX avg latency {avg_ms:.1f}ms exceeds 500ms threshold")

    def test_pdf_generation_latency(self):
        """PDF generation should complete within 1s for simple documents."""
        start = time.time()
        for _ in range(5):
            self.pdf_gen.generate_agreement(
                "Agreement",
                [{"name": "A", "role": "B"}],
                ["Term: 12 months"],
                "2026-01-01",
                "t1",
            )
        elapsed = time.time() - start
        avg_ms = (elapsed / 5) * 1000
        self.assertLess(avg_ms, 1000, f"PDF avg latency {avg_ms:.1f}ms exceeds 1000ms threshold")

    def test_document_size_reasonable(self):
        """Generated documents should be within reasonable size bounds."""
        data, _ = self.docx_gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        self.assertLess(len(data), 500 * 1024, "DOCX should be under 500KB")
        data, _ = self.pdf_gen.generate_agreement(
            "Agreement",
            [{"name": "A", "role": "B"}],
            ["Term: 12 months"],
            "2026-01-01",
            "t1",
        )
        self.assertLess(len(data), 500 * 1024, "PDF should be under 500KB")


if __name__ == "__main__":
    unittest.main()
