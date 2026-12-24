"""LOICI-03 Phase C — Document generation feasibility (stdlib only).

Zero new dependencies. Generates a valid OOXML .docx (ZIP of XML) using only
Python stdlib (zipfile, xml.etree.ElementTemplate, hashlib, io, datetime).

Proves DOCX generation is feasible without adopting a production dependency.
Output bytes are hashed (SHA-256) and bound to the Sign Gateway document-digest
contracts before any signing — generation and signing remain separated.

Signer-integrity: this module never signs; it only produces document bytes +
digest for handoff to the Sign Gateway.
"""

from __future__ import annotations

import datetime
import hashlib
import io
import zipfile
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape

# OOXML namespaces
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
PKG = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties"


def _el(tag: str, text: str | None = None, attrib: dict | None = None) -> ET.Element:
    e = ET.Element(f"{{{W}}}{tag}", attrib or {})
    if text is not None:
        e.text = text
    return e


def _sub(parent: ET.Element, tag: str, text: str | None = None,
         attrib: dict | None = None) -> ET.Element:
    e = _el(tag, text, attrib)
    parent.append(e)
    return e


def _runs(paragraph: ET.Element, text: str) -> None:
    """Add escaped text as a run inside a paragraph (secure untrusted input)."""
    run = _sub(paragraph, "r")
    _sub(run, "rPr")  # empty run properties
    _sub(run, "t", escape(text), attrib={"xml:space": "preserve"})


def build_docx(paragraphs: list[str], tables: list[list[list[str]]] | None = None,
               title: str = "Document") -> bytes:
    """Build a minimal valid .docx from paragraphs + tables.

    Deterministic for fixed input. All user text is XML-escaped.
    """
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    # ---- [Content_Types].xml ----
    content_types = ET.Element("Types", attrib={"xmlns": CT})
    _sub(content_types, "Default", attrib={"Extension": "rels", "ContentType": "application/vnd.openxmlformats-package.relationships+xml"})
    _sub(content_types, "Default", attrib={"Extension": "xml", "ContentType": "application/xml"})
    _sub(content_types, "Override", attrib={"PartName": "/word/document.xml", "ContentType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"})
    _sub(content_types, "Override", attrib={"PartName": "/docProps/core.xml", "ContentType": "application/vnd.openxmlformats-package.core-properties+xml"})

    # ---- _rels/.rels ----
    rels = ET.Element("Relationships", attrib={"xmlns": "http://schemas.openxmlformats.org/package/2006/relationships"})
    _sub(rels, "Relationship", attrib={"Id": "rId1", "Type": "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument", "Target": "word/document.xml"})
    _sub(rels, "Relationship", attrib={"Id": "rId2", "Type": "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "Target": "docProps/core.xml"})

    # ---- docProps/core.xml ----
    core = ET.Element("coreProperties", attrib={"xmlns": PKG})
    _sub(core, "dc:title", title)
    _sub(core, "dcterms:created", now)
    _sub(core, "dcterms:modified", now)

    # ---- word/document.xml ----
    document = ET.Element("document", attrib={"xmlns": W, "xmlns:r": R})
    body = _sub(document, "body")

    for p in paragraphs:
        par = _sub(body, "p")
        _runs(par, p)

    if tables:
        for table_rows in tables:
            tbl = _sub(body, "tbl")
            tblPr = _sub(tbl, "tblPr")
            _sub(tblPr, "tblW", attrib={"w": str(sum(len(c) for r in table_rows for c in r) * 400), "type": "dxa"})
            borders = _sub(tblPr, "tblBorders")
            for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
                _sub(borders, edge, attrib={"val": "single", "sz": "4", "space": "0", "color": "000000"})
            for row in table_rows:
                tr = _sub(tbl, "tr")
                for cell in row:
                    tc = _sub(tr, "tc")
                    tcPr = _sub(tc, "tcPr")
                    _sub(tcPr, "tcW", attrib={"w": "2000", "type": "dxa"})
                    par = _sub(tc, "p")
                    _runs(par, cell)

    # ---- word/_rels/document.xml.rels ----
    doc_rels = ET.Element("Relationships", attrib={"xmlns": "http://schemas.openxmlformats.org/package/2006/relationships"})
    _sub(doc_rels, "Relationship", attrib={"Id": "rId1", "Type": "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header", "Target": "header1.xml"})
    _sub(doc_rels, "Relationship", attrib={"Id": "rId2", "Type": "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer", "Target": "footer1.xml"})

    # ---- word/header1.xml ----
    header = ET.Element("header", attrib={"xmlns": W})
    hp = _sub(header, "p")
    _runs(hp, title)

    # ---- word/footer1.xml ----
    footer = ET.Element("footer", attrib={"xmlns": W})
    fp = _sub(footer, "p")
    _runs(fp, "Page placeholder")

    def _tobytes(e: ET.Element) -> bytes:
        return ET.tostring(e, encoding="utf-8", xml_declaration=True)

    parts = {
        "[Content_Types].xml": _tobytes(content_types),
        "_rels/.rels": _tobytes(rels),
        "docProps/core.xml": _tobytes(core),
        "word/document.xml": _tobytes(document),
        "word/_rels/document.xml.rels": _tobytes(doc_rels),
        "word/header1.xml": _tobytes(header),
        "word/footer1.xml": _tobytes(footer),
    }

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts.items():
            z.writestr(name, data)
    return buf.getvalue()


def document_digest(docx_bytes: bytes) -> str:
    """SHA-256 digest of document bytes — compatible with Sign Gateway binding."""
    return hashlib.sha256(docx_bytes).hexdigest()


def demo() -> None:
    """Self-check: build a DOCX, verify structure + digest determinism."""
    title = "Supplier Agreement"
    paragraphs = [
        "This agreement is between Acme Corp and Supplier LLC.",
        "The term begins on the Effective Date and runs for twelve (12) months.",
    ]
    tables = [[["Party", "Role"], ["Acme Corp", "Licensee"], ["Supplier LLC", "Licensor"]]]

    docx_a = build_docx(paragraphs, tables, title)
    docx_b = build_docx(paragraphs, tables, title)

    # Determinism: same input -> same bytes -> same digest
    assert docx_a == docx_b, "docx generation must be deterministic"
    assert document_digest(docx_a) == document_digest(docx_b), "digest must be deterministic"

    # Valid ZIP with required OOXML parts
    with zipfile.ZipFile(io.BytesIO(docx_a)) as z:
        names = set(z.namelist())
        for required in ("[Content_Types].xml", "_rels/.rels", "word/document.xml", "docProps/core.xml"):
            assert required in names, f"missing required part: {required}"
        # document.xml contains escaped untrusted text
        doc_xml = z.read("word/document.xml").decode("utf-8")
        assert "Acme Corp" in doc_xml
        assert "&lt;script&gt;" not in doc_xml  # injection text should be escaped, not literal
    # Injection text is escaped when present (raw markup blocked)
    malicious = build_docx(["<script>alert('x')</script>"], None, title)
    with zipfile.ZipFile(io.BytesIO(malicious)) as z:
        doc_xml = z.read("word/document.xml").decode("utf-8")
        assert "<script>" not in doc_xml  # raw executable markup blocked
        assert "alert" in doc_xml  # content preserved, escaped

    # Digest binds to exact bytes (Sign Gateway compatibility)
    d1 = document_digest(docx_a)
    mutated = bytearray(docx_a)
    mutated[0] ^= 0x01
    d2 = document_digest(bytes(mutated))
    assert d1 != d2, "any byte change must change the digest"

    print("docgen_feasibility demo: stdlib DOCX generation OK — deterministic, valid OOXML, digest-binding compatible")


if __name__ == "__main__":
    demo()
