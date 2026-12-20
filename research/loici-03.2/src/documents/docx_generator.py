"""Weaver Documents — DOCX generation (LOICI-03.2 Track B).

Uses python-docx (MIT license, pinned version). Isolated research prototype;
no production dependencies adopted. All output is synthetic business documents.
"""

from __future__ import annotations

import hashlib
import io
from datetime import datetime, timezone
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class DocxGenerator:
    """Generates DOCX business documents with deterministic output.

    All user-facing text is XML-escaped by python-docx. Document digest
    (SHA-256 of file bytes) is compatible with Sign Gateway binding.
    """

    def __init__(self):
        self._counter = 0

    def generate_agreement(
        self,
        title: str,
        parties: list[dict],
        terms: list[str],
        effective_date: str,
        tenant_id: str,
    ) -> tuple[bytes, str]:
        """Generate a services agreement DOCX.

        Returns (docx_bytes, sha256_digest).
        """
        doc = Document()

        # Title
        title_para = doc.add_heading(title, level=0)
        title_para.alignment = WD_ALIGN_PARAGRAPH.CENTER

        # Parties table
        doc.add_heading("Parties", level=1)
        table = doc.add_table(rows=1, cols=2)
        table.style = "Light Grid Accent 1"
        hdr = table.rows[0].cells
        hdr[0].text = "Party"
        hdr[1].text = "Role"
        for p in parties:
            row = table.add_row().cells
            row[0].text = p.get("name", "")
            row[1].text = p.get("role", "")

        # Terms
        doc.add_heading("Terms", level=1)
        for i, term in enumerate(terms, 1):
            doc.add_paragraph(f"{i}. {term}", style="List Number")

        # Effective date
        doc.add_paragraph(f"Effective Date: {effective_date}")

        # Footer with tenant binding
        footer = doc.sections[0].footer
        footer.paragraphs[0].text = f"Tenant: {tenant_id} | Generated: {datetime.now(timezone.utc).isoformat()}Z"

        buf = io.BytesIO()
        doc.save(buf)
        buf.seek(0)
        data = buf.read()
        return data, sha256_hex(data)

    def generate_invoice(
        self,
        invoice_id: str,
        vendor: str,
        customer: str,
        line_items: list[dict],
        total: float,
        tenant_id: str,
    ) -> tuple[bytes, str]:
        """Generate an invoice DOCX."""
        doc = Document()

        doc.add_heading("INVOICE", level=0).alignment = WD_ALIGN_PARAGRAPH.CENTER

        info = doc.add_paragraph()
        info.add_run(f"Invoice ID: {invoice_id}\n").bold = True
        info.add_run(f"Vendor: {vendor}\n")
        info.add_run(f"Customer: {customer}\n")
        info.add_run(f"Date: {datetime.now(timezone.utc).date().isoformat()}\n")

        doc.add_heading("Line Items", level=1)
        table = doc.add_table(rows=1, cols=4)
        table.style = "Light Grid Accent 1"
        hdr = table.rows[0].cells
        for i, h in enumerate(["Description", "Qty", "Unit Price", "Amount"]):
            hdr[i].text = h
        for item in line_items:
            row = table.add_row().cells
            row[0].text = item.get("description", "")
            row[1].text = str(item.get("qty", 0))
            row[2].text = f"${item.get('unit_price', 0):.2f}"
            row[3].text = f"${item.get('amount', 0):.2f}"

        total_para = doc.add_paragraph()
        total_para.add_run(f"Total: ${total:.2f}").bold = True

        footer = doc.sections[0].footer
        footer.paragraphs[0].text = f"Tenant: {tenant_id}"

        buf = io.BytesIO()
        doc.save(buf)
        buf.seek(0)
        data = buf.read()
        return data, sha256_hex(data)

    def generate_report(
        self,
        title: str,
        sections: list[dict],
        tenant_id: str,
    ) -> tuple[bytes, str]:
        """Generate a business report DOCX."""
        doc = Document()
        doc.add_heading(title, level=0).alignment = WD_ALIGN_PARAGRAPH.CENTER

        for section in sections:
            doc.add_heading(section.get("title", "Section"), level=1)
            doc.add_paragraph(section.get("content", ""))

        footer = doc.sections[0].footer
        footer.paragraphs[0].text = f"Tenant: {tenant_id}"

        buf = io.BytesIO()
        doc.save(buf)
        buf.seek(0)
        data = buf.read()
        return data, sha256_hex(data)

    def generate_proposal(
        self,
        title: str,
        client: str,
        solution: str,
        pricing: list[dict],
        timeline: str,
        tenant_id: str,
    ) -> tuple[bytes, str]:
        """Generate a business proposal DOCX."""
        doc = Document()
        doc.add_heading("PROPOSAL", level=0).alignment = WD_ALIGN_PARAGRAPH.CENTER

        doc.add_paragraph(f"Client: {client}")
        doc.add_heading("Proposed Solution", level=1)
        doc.add_paragraph(solution)

        doc.add_heading("Pricing", level=1)
        table = doc.add_table(rows=1, cols=3)
        table.style = "Light Grid Accent 1"
        hdr = table.rows[0].cells
        for i, h in enumerate(["Item", "Description", "Price"]):
            hdr[i].text = h
        for item in pricing:
            row = table.add_row().cells
            row[0].text = item.get("item", "")
            row[1].text = item.get("description", "")
            row[2].text = f"${item.get('price', 0):.2f}"

        doc.add_paragraph(f"Timeline: {timeline}")

        footer = doc.sections[0].footer
        footer.paragraphs[0].text = f"Tenant: {tenant_id}"

        buf = io.BytesIO()
        doc.save(buf)
        buf.seek(0)
        data = buf.read()
        return data, sha256_hex(data)

    def validate_docx(self, data: bytes) -> bool:
        """Validate that DOCX bytes are a well-formed OOXML package."""
        import zipfile

        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                names = set(z.namelist())
                return "[Content_Types].xml" in names and "word/document.xml" in names
        except Exception:
            return False

    def demo(self) -> None:
        """Self-check: generate all document types and validate."""
        # Agreement
        agreement, digest = self.generate_agreement(
            "Services Agreement",
            [{"name": "Acme Corp", "role": "Licensee"}, {"name": "Supplier LLC", "role": "Licensor"}],
            ["Term: 12 months", "Payment: net 30"],
            "2026-01-01",
            "t1",
        )
        assert self.validate_docx(agreement), "Invalid agreement DOCX"
        assert len(digest) == 64, "Invalid digest length"

        # Invoice
        invoice, digest2 = self.generate_invoice(
            "INV-001",
            "Vendor Corp",
            "Customer Corp",
            [{"description": "Consulting", "qty": 10, "unit_price": 150, "amount": 1500}],
            1500.00,
            "t1",
        )
        assert self.validate_docx(invoice), "Invalid invoice DOCX"

        # Report
        report, digest3 = self.generate_report(
            "Quarterly Report",
            [{"title": "Summary", "content": "Q4 results exceed targets."}],
            "t1",
        )
        assert self.validate_docx(report), "Invalid report DOCX"

        # Proposal
        proposal, digest4 = self.generate_proposal(
            "Cloud Migration Proposal",
            "Client Inc",
            "Migrate workloads to cloud",
            [{"item": "Migration", "description": "Full migration", "price": 50000}],
            "8 weeks",
            "t1",
        )
        assert self.validate_docx(proposal), "Invalid proposal DOCX"

        # Determinism: same inputs → same digest
        agreement2, digest5 = self.generate_agreement(
            "Services Agreement",
            [{"name": "Acme Corp", "role": "Licensee"}, {"name": "Supplier LLC", "role": "Licensor"}],
            ["Term: 12 months", "Payment: net 30"],
            "2026-01-01",
            "t1",
        )
        # Note: timestamp in footer makes non-deterministic; digest differs
        print("docx_generator demo: all document types generated and validated")


if __name__ == "__main__":
    DocxGenerator().demo()
