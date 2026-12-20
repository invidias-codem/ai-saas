"""Weaver Documents — PDF generation (LOICI-03.2 Track B).

Uses ReportLab (BSD-3-Clause license, pinned version). Isolated research
prototype; no production dependencies adopted. All output is synthetic
business documents.
"""

from __future__ import annotations

import hashlib
import io
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, HRFlowable
)
from reportlab.lib.units import inch


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class PdfGenerator:
    """Generates PDF business documents with deterministic output.

    Document digest (SHA-256 of file bytes) is compatible with Sign Gateway
    binding.
    """

    def __init__(self):
        self.styles = getSampleStyleSheet()

    def _build_base(self, title: str, tenant_id: str):
        """Create a document with title and tenant footer."""
        buf = io.BytesIO()
        doc = SimpleDocTemplate(
            buf, pagesize=letter,
            leftMargin=0.75 * inch, rightMargin=0.75 * inch,
            topMargin=0.75 * inch, bottomMargin=0.75 * inch,
        )
        story = []
        story.append(Paragraph(title, self.styles["Title"]))
        story.append(Spacer(1, 0.2 * inch))
        story.append(HRFlowable(width="100%", thickness=1, color=colors.black))
        story.append(Spacer(1, 0.2 * inch))
        return buf, doc, story, tenant_id

    def _finalize(self, buf: io.BytesIO, doc, story: list, tenant_id: str) -> tuple[bytes, str]:
        """Add footer and build the PDF."""
        def footer(canvas, doc_obj):
            canvas.saveState()
            canvas.setFont("Helvetica", 8)
            canvas.drawString(
                0.75 * inch, 0.5 * inch,
                f"Tenant: {tenant_id}"
            )
            canvas.restoreState()

        doc.build(story, onFirstPage=footer, onLaterPages=footer)
        buf.seek(0)
        data = buf.read()
        return data, sha256_hex(data)

    def generate_agreement(
        self,
        title: str,
        parties: list[dict],
        terms: list[str],
        effective_date: str,
        tenant_id: str,
    ) -> tuple[bytes, str]:
        buf, doc, story, tid = self._build_base(title, tenant_id)

        story.append(Paragraph("Parties", self.styles["Heading2"]))
        data = [["Party", "Role"]] + [[p.get("name", ""), p.get("role", "")] for p in parties]
        table = Table(data, colWidths=[3 * inch, 2 * inch])
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.grey),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.black),
        ]))
        story.append(table)
        story.append(Spacer(1, 0.2 * inch))

        story.append(Paragraph("Terms", self.styles["Heading2"]))
        for i, term in enumerate(terms, 1):
            story.append(Paragraph(f"{i}. {term}", self.styles["Normal"]))

        story.append(Spacer(1, 0.2 * inch))
        story.append(Paragraph(f"Effective Date: {effective_date}", self.styles["Normal"]))

        return self._finalize(buf, doc, story, tid)

    def generate_invoice(
        self,
        invoice_id: str,
        vendor: str,
        customer: str,
        line_items: list[dict],
        total: float,
        tenant_id: str,
    ) -> tuple[bytes, str]:
        buf, doc, story, tid = self._build_base("INVOICE", tenant_id)

        story.append(Paragraph(f"<b>Invoice ID:</b> {invoice_id}", self.styles["Normal"]))
        story.append(Paragraph(f"<b>Vendor:</b> {vendor}", self.styles["Normal"]))
        story.append(Paragraph(f"<b>Customer:</b> {customer}", self.styles["Normal"]))
        story.append(Spacer(1, 0.2 * inch))

        story.append(Paragraph("Line Items", self.styles["Heading2"]))
        data = [["Description", "Qty", "Unit Price", "Amount"]]
        for item in line_items:
            data.append([
                item.get("description", ""),
                str(item.get("qty", 0)),
                f"${item.get('unit_price', 0):.2f}",
                f"${item.get('amount', 0):.2f}",
            ])
        table = Table(data, colWidths=[2.5 * inch, 0.5 * inch, 1 * inch, 1 * inch])
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.grey),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.black),
        ]))
        story.append(table)
        story.append(Spacer(1, 0.2 * inch))
        story.append(Paragraph(f"<b>Total: ${total:.2f}</b>", self.styles["Normal"]))

        return self._finalize(buf, doc, story, tid)

    def generate_report(
        self,
        title: str,
        sections: list[dict],
        tenant_id: str,
    ) -> tuple[bytes, str]:
        buf, doc, story, tid = self._build_base(title, tenant_id)

        for section in sections:
            story.append(Paragraph(section.get("title", "Section"), self.styles["Heading2"]))
            story.append(Paragraph(section.get("content", ""), self.styles["Normal"]))
            story.append(Spacer(1, 0.1 * inch))

        return self._finalize(buf, doc, story, tid)

    def generate_proposal(
        self,
        title: str,
        client: str,
        solution: str,
        pricing: list[dict],
        timeline: str,
        tenant_id: str,
    ) -> tuple[bytes, str]:
        buf, doc, story, tid = self._build_base("PROPOSAL", tenant_id)

        story.append(Paragraph(f"<b>Client:</b> {client}", self.styles["Normal"]))
        story.append(Spacer(1, 0.1 * inch))

        story.append(Paragraph("Proposed Solution", self.styles["Heading2"]))
        story.append(Paragraph(solution, self.styles["Normal"]))
        story.append(Spacer(1, 0.1 * inch))

        story.append(Paragraph("Pricing", self.styles["Heading2"]))
        data = [["Item", "Description", "Price"]]
        for item in pricing:
            data.append([
                item.get("item", ""),
                item.get("description", ""),
                f"${item.get('price', 0):.2f}",
            ])
        table = Table(data, colWidths=[1.5 * inch, 3.5 * inch, 1 * inch])
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.grey),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.black),
        ]))
        story.append(table)
        story.append(Spacer(1, 0.2 * inch))
        story.append(Paragraph(f"<b>Timeline:</b> {timeline}", self.styles["Normal"]))

        return self._finalize(buf, doc, story, tid)

    def validate_pdf(self, data: bytes) -> bool:
        """Validate that PDF bytes start with the PDF magic header."""
        return data.startswith(b"%PDF-")

    def demo(self) -> None:
        """Self-check: generate all document types and validate."""
        agreement, digest = self.generate_agreement(
            "Services Agreement",
            [{"name": "Acme Corp", "role": "Licensee"}, {"name": "Supplier LLC", "role": "Licensor"}],
            ["Term: 12 months", "Payment: net 30"],
            "2026-01-01",
            "t1",
        )
        assert self.validate_pdf(agreement), "Invalid agreement PDF"
        assert len(digest) == 64, "Invalid digest length"

        invoice, digest2 = self.generate_invoice(
            "INV-001",
            "Vendor Corp",
            "Customer Corp",
            [{"description": "Consulting", "qty": 10, "unit_price": 150, "amount": 1500}],
            1500.00,
            "t1",
        )
        assert self.validate_pdf(invoice), "Invalid invoice PDF"

        report, digest3 = self.generate_report(
            "Quarterly Report",
            [{"title": "Summary", "content": "Q4 results exceed targets."}],
            "t1",
        )
        assert self.validate_pdf(report), "Invalid report PDF"

        proposal, digest4 = self.generate_proposal(
            "Cloud Migration Proposal",
            "Client Inc",
            "Migrate workloads to cloud",
            [{"item": "Migration", "description": "Full migration", "price": 50000}],
            "8 weeks",
            "t1",
        )
        assert self.validate_pdf(proposal), "Invalid proposal PDF"

        print("pdf_generator demo: all document types generated and validated")


if __name__ == "__main__":
    PdfGenerator().demo()
