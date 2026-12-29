"""Isolated feasibility tests for stdlib DOCX generation.

Run: PYTHONPATH=src python3 -m unittest discover -s tests
"""

from __future__ import annotations

import io
import unittest
from zipfile import ZipFile

from docgen_feasibility import build_docx, document_digest


class TestDocGenFeasibility(unittest.TestCase):
    def setUp(self):
        self.paragraphs = [
            "Agreement between Acme Corp and Supplier LLC.",
            "Term: twelve (12) months from the Effective Date.",
        ]
        self.tables = [[["Party", "Role"], ["Acme Corp", "Licensee"], ["Supplier LLC", "Licensor"]]]

    def test_builds_valid_docx_zip(self):
        docx = build_docx(self.paragraphs, self.tables, "Agreement")
        with ZipFile(io.BytesIO(docx)) as z:
            names = set(z.namelist())
        for required in ("[Content_Types].xml", "_rels/.rels", "word/document.xml", "docProps/core.xml"):
            self.assertIn(required, names)

    def test_contains_paragraphs_and_tables(self):
        docx = build_docx(self.paragraphs, self.tables, "Agreement")
        with ZipFile(io.BytesIO(docx)) as z:
            doc_xml = z.read("word/document.xml").decode("utf-8")
        self.assertIn("Acme Corp", doc_xml)
        self.assertIn("Supplier LLC", doc_xml)
        self.assertIn("Licensee", doc_xml)

    def test_deterministic(self):
        a = build_docx(self.paragraphs, self.tables, "Agreement")
        b = build_docx(self.paragraphs, self.tables, "Agreement")
        self.assertEqual(a, b)

    def test_digest_deterministic(self):
        a = build_docx(self.paragraphs, self.tables, "Agreement")
        b = build_docx(self.paragraphs, self.tables, "Agreement")
        self.assertEqual(document_digest(a), document_digest(b))

    def test_digest_changes_on_mutation(self):
        a = build_docx(self.paragraphs, self.tables, "Agreement")
        mutated = bytearray(a)
        mutated[0] ^= 0x01
        self.assertNotEqual(document_digest(a), document_digest(bytes(mutated)))

    def test_escapes_untrusted_input(self):
        malicious = build_docx(["<script>alert('x')</script>"], None, "Doc")
        with ZipFile(io.BytesIO(malicious)) as z:
            doc_xml = z.read("word/document.xml").decode("utf-8")
        # Raw executable markup must NOT appear; content preserved in escaped form
        self.assertNotIn("<script>", doc_xml)
        self.assertIn("alert", doc_xml)

    def test_empty_document(self):
        docx = build_docx([], None, "Empty")
        self.assertIsInstance(docx, bytes)
        self.assertGreater(len(docx), 0)
        self.assertEqual(document_digest(docx), document_digest(build_docx([], None, "Empty")))


if __name__ == "__main__":
    unittest.main()
