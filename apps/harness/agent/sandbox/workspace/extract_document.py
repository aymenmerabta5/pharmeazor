#!/usr/bin/env python3
"""Read a document from the pharmeazor agent sandbox.

This script is the sandbox-side implementation of the `extract_document` agent
tool. Every input arrives through the environment, so no caller-supplied value
is ever interpolated into a shell command:

    PHARMEAZOR_DOCUMENT_PATH   required, path of the document to read
    PHARMEAZOR_MAX_PAGES       optional, maximum number of pages to read
    PHARMEAZOR_MAX_CHARACTERS  optional, maximum characters of text to return

The path must resolve inside the sandbox workspace: a relative path is resolved
against the working directory, and a symlink that escapes the workspace is
rejected. The input file and every archive it contains are size-checked, and
extraction stops at fixed page, sheet, row, cell and character limits so a
hostile document cannot exhaust the sandbox.

The script prints exactly one JSON object on stdout. Diagnostics go to stderr.
"""

from __future__ import annotations

import json
import os
import sys

ENV_PATH = "PHARMEAZOR_DOCUMENT_PATH"
ENV_MAX_PAGES = "PHARMEAZOR_MAX_PAGES"
ENV_MAX_CHARACTERS = "PHARMEAZOR_MAX_CHARACTERS"

# Keep in sync with `SANDBOX_DEFAULT_MAX_CHARACTERS` in
# `agent/lib/sandbox-contract.ts`, which the tool always sends explicitly.
DEFAULT_MAX_CHARACTERS = 24_000

# Keep in sync with `SANDBOX_MAX_PATH_CHARACTERS` in `sandbox-contract.ts`.
MAX_PATH_CHARACTERS = 4_096

# Fixed ceilings. The caller can ask for fewer, never for more.
MAX_PAGES = 2_000
MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_ARCHIVE_UNCOMPRESSED_BYTES = 256 * 1024 * 1024
MAX_SHEETS = 64
MAX_ROWS = 50_000
MAX_CELLS = 250_000
MAX_CELL_CHARACTERS = 32_768
MAX_PARAGRAPHS = 20_000
MAX_TABLES = 200
MAX_TABLE_ROWS = 10_000
MAX_SHEET_TITLE_CHARACTERS = 128
MAX_METADATA_ENTRIES = 20
MAX_METADATA_KEY_CHARACTERS = 64
MAX_METADATA_VALUE_CHARACTERS = 512

EXIT_OK = 0
EXIT_INPUT = 2
EXIT_NO_TEXT = 3


def fail(code: int, message: str) -> "NoReturn":
    """Report a fatal problem on stderr and stop with the given exit code."""
    sys.stderr.write(message.rstrip() + "\n")
    raise SystemExit(code)


def positive_int_env(name: str, fallback: int) -> int:
    """Read a positive integer from the environment, ignoring unusable values."""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return fallback
    try:
        value = int(raw)
    except ValueError:
        return fallback
    return value if value > 0 else fallback


class TextBudget:
    """Accumulates extracted text up to a hard character limit."""

    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.used = 0
        self.exhausted = False

    def take(self, text: str) -> str:
        """Keep what still fits, mark the budget exhausted after a cut."""
        if self.exhausted or not text:
            return ""
        remaining = self.limit - self.used
        if remaining <= 0:
            self.exhausted = True
            return ""
        if len(text) > remaining:
            text = text[:remaining]
            self.exhausted = True
        self.used += len(text)
        return text


def document_path() -> str:
    """Read the document path from the environment and confine it to the workspace."""
    raw = os.environ.get(ENV_PATH, "").strip()
    if not raw:
        fail(EXIT_INPUT, "%s is not set" % ENV_PATH)
    if len(raw) > MAX_PATH_CHARACTERS:
        fail(EXIT_INPUT, "the document path is longer than %d characters" % MAX_PATH_CHARACTERS)
    if "\x00" in raw:
        fail(EXIT_INPUT, "the document path contains a NUL byte")
    root = os.path.realpath(os.getcwd())
    resolved = os.path.realpath(raw)
    try:
        inside = os.path.commonpath([root, resolved]) == root
    except ValueError:
        # Different drives or an unparsable path on Windows.
        inside = False
    if not inside:
        fail(EXIT_INPUT, "the document path escapes the sandbox workspace: %s" % raw)
    if not os.path.isfile(resolved):
        fail(EXIT_INPUT, "the document does not exist: %s" % raw)
    return resolved


def check_file_size(path: str) -> None:
    """Reject a document larger than the fixed input cap."""
    try:
        size = os.stat(path).st_size
    except OSError as error:
        fail(EXIT_INPUT, "the document cannot be inspected: %s" % error)
    if size > MAX_FILE_BYTES:
        fail(
            EXIT_INPUT,
            "the document is larger than the %d MiB sandbox limit: %d bytes"
            % (MAX_FILE_BYTES // (1024 * 1024), size),
        )


def check_archive_size(path: str) -> None:
    """Reject a zip container (docx, xlsx) whose declared contents expand too far."""
    import zipfile

    try:
        with zipfile.ZipFile(path) as archive:
            total = 0
            for info in archive.infolist():
                total += info.file_size
                if total > MAX_ARCHIVE_UNCOMPRESSED_BYTES:
                    fail(
                        EXIT_INPUT,
                        "the document expands beyond the %d MiB sandbox limit"
                        % (MAX_ARCHIVE_UNCOMPRESSED_BYTES // (1024 * 1024)),
                    )
    except zipfile.BadZipFile:
        fail(EXIT_INPUT, "the document is not a readable archive: %s" % path)


def bounded_metadata(metadata: dict) -> dict:
    """Cap attacker-controlled document properties."""
    bounded = {}
    for index, (key, value) in enumerate(metadata.items()):
        if index >= MAX_METADATA_ENTRIES:
            break
        bounded[str(key)[:MAX_METADATA_KEY_CHARACTERS]] = str(value)[
            :MAX_METADATA_VALUE_CHARACTERS
        ]
    return bounded


def pdf_metadata(reader: object) -> dict:
    """Return the PDF metadata as plain strings."""
    raw = getattr(reader, "metadata", None)
    if not raw:
        return {}
    metadata = {}
    for key, value in dict(raw).items():
        if value is None:
            continue
        metadata[str(key).lstrip("/")] = str(value)
    return bounded_metadata(metadata)


def read_pdf_with_pdfminer(path: str, max_pages: int, budget: TextBudget) -> tuple[list[str], list[str]]:
    """Extract PDF text with pdfminer.six, which recovers layouts pypdf misses."""
    from io import StringIO

    from pdfminer.converter import TextConverter
    from pdfminer.layout import LAParams
    from pdfminer.pdfdocument import PDFDocument
    from pdfminer.pdfinterp import PDFPageInterpreter, PDFResourceManager
    from pdfminer.pdfpage import PDFPage
    from pdfminer.pdfparser import PDFParser

    warnings: list[str] = []
    pages: list[str] = []
    page_limit = min(max_pages, MAX_PAGES) if max_pages else MAX_PAGES
    with open(path, "rb") as handle:
        parser = PDFParser(handle)
        document = PDFDocument(parser)
        resources = PDFResourceManager()
        for page in PDFPage.create_pages(document):
            if budget.exhausted or len(pages) >= page_limit:
                break
            output = StringIO()
            device = TextConverter(resources, output, laparams=LAParams())
            PDFPageInterpreter(resources, device).process_page(page)
            pages.append(budget.take(output.getvalue()))
    return pages, warnings


def read_pdf(path: str, max_pages: int, budget: TextBudget) -> dict:
    """Read a PDF and return its pages, metadata, and warnings."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    warnings: list[str] = []
    encrypted = bool(reader.is_encrypted)
    if encrypted:
        try:
            reader.decrypt("")
        except Exception as error:  # noqa: BLE001 - the message becomes a warning
            warnings.append("the PDF is encrypted and could not be opened: %s" % error)

    total = len(reader.pages)
    limit = min(total, max_pages, MAX_PAGES) if max_pages else min(total, MAX_PAGES)
    texts: list[str] = []
    for index in range(limit):
        if budget.exhausted:
            break
        try:
            texts.append(budget.take(reader.pages[index].extract_text() or ""))
        except Exception as error:  # noqa: BLE001 - one broken page must not lose the document
            texts.append("")
            warnings.append("page %d could not be read: %s" % (index + 1, error))

    if not budget.exhausted and not any(text.strip() for text in texts):
        fallback, fallback_warnings = read_pdf_with_pdfminer(path, max_pages, budget)
        if any(text.strip() for text in fallback):
            warnings.append("pypdf recovered no text; the text below comes from pdfminer.six")
            texts = fallback
            warnings.extend(fallback_warnings)
        elif encrypted:
            warnings.append(
                "the PDF is encrypted and no password was supplied, so no text could be read"
            )
        else:
            warnings.append(
                "the PDF has no text layer, so it is probably a scan; "
                "the sandbox has no OCR engine"
            )

    return {
        "kind": "pdf",
        "pageCount": total,
        "pages": [
            {"page": index + 1, "text": text} for index, text in enumerate(texts)
        ],
        "metadata": pdf_metadata(reader),
        "warnings": warnings,
    }


def read_docx(path: str, budget: TextBudget) -> dict:
    """Read a Word document and return its paragraphs and tables, capped."""
    import docx

    document = docx.Document(path)
    blocks: list[str] = []
    paragraphs = 0
    for paragraph in document.paragraphs:
        if budget.exhausted or paragraphs >= MAX_PARAGRAPHS:
            break
        paragraphs += 1
        text = paragraph.text.strip()
        if text:
            kept = budget.take(text)
            if kept:
                blocks.append(kept)
    table_rows = 0
    for table_index, table in enumerate(document.tables, start=1):
        if budget.exhausted or table_index > MAX_TABLES or table_rows >= MAX_TABLE_ROWS:
            break
        blocks.append(budget.take("--- table %d ---" % table_index))
        for row in table.rows:
            if budget.exhausted or table_rows >= MAX_TABLE_ROWS:
                break
            table_rows += 1
            cells = (cell.text.strip()[:MAX_CELL_CHARACTERS] for cell in row.cells)
            kept = budget.take(" | ".join(cells))
            if kept:
                blocks.append(kept)
    core = document.core_properties
    metadata = bounded_metadata(
        {
            "title": core.title or "",
            "author": core.author or "",
            "subject": core.subject or "",
        }
    )
    return {
        "kind": "docx",
        "pageCount": None,
        "pages": [],
        "blocks": blocks,
        "metadata": metadata,
        "warnings": [],
    }


def read_xlsx(path: str, budget: TextBudget) -> dict:
    """Read a spreadsheet and return every sheet as tab-separated rows, capped."""
    import openpyxl

    workbook = openpyxl.load_workbook(path, data_only=True, read_only=True)
    blocks: list[str] = []
    rows = 0
    cells = 0
    try:
        for sheet_index, sheet in enumerate(workbook.worksheets):
            if budget.exhausted or sheet_index >= MAX_SHEETS or rows >= MAX_ROWS:
                break
            blocks.append(
                budget.take("--- sheet %s ---" % str(sheet.title)[:MAX_SHEET_TITLE_CHARACTERS])
            )
            for row in sheet.iter_rows(values_only=True):
                if budget.exhausted or rows >= MAX_ROWS or cells >= MAX_CELLS:
                    break
                rows += 1
                rendered = []
                for cell in row:
                    if cells >= MAX_CELLS:
                        break
                    cells += 1
                    value = "" if cell is None else str(cell)
                    rendered.append(value[:MAX_CELL_CHARACTERS])
                line = "\t".join(rendered)
                if line.strip():
                    kept = budget.take(line)
                    if kept:
                        blocks.append(kept)
    finally:
        workbook.close()
    return {
        "kind": "xlsx",
        "pageCount": None,
        "pages": [],
        "blocks": blocks,
        "metadata": {},
        "warnings": [],
    }


def read_document(path: str, max_pages: int, budget: TextBudget) -> dict:
    """Read a supported document and return a uniform result."""
    lowered = path.lower()
    if lowered.endswith(".pdf"):
        return read_pdf(path, max_pages, budget)
    if lowered.endswith(".docx"):
        check_archive_size(path)
        return read_docx(path, budget)
    if lowered.endswith(".xlsx"):
        check_archive_size(path)
        return read_xlsx(path, budget)
    fail(
        EXIT_INPUT,
        "unsupported document type: %s (supported: .pdf, .docx, .xlsx)" % path,
    )


def document_text(result: dict) -> str:
    """Render the extracted content as one text block."""
    if result["pages"]:
        return "\n".join(
            "----- page %d -----\n%s" % (page["page"], page["text"])
            for page in result["pages"]
        )
    return "\n".join(result.get("blocks", []))


def main() -> int:
    """Read the requested document and print the result as JSON."""
    path = document_path()
    check_file_size(path)
    max_pages = positive_int_env(ENV_MAX_PAGES, 0)
    max_characters = positive_int_env(ENV_MAX_CHARACTERS, DEFAULT_MAX_CHARACTERS)

    budget = TextBudget(max_characters)
    result = read_document(path, max_pages, budget)
    text = document_text(result)
    truncated = budget.exhausted or len(text) > max_characters
    if len(text) > max_characters:
        text = text[:max_characters]

    payload = {
        "path": path,
        "kind": result["kind"],
        "pageCount": result["pageCount"],
        "extractedPages": len(result["pages"]) if result["pages"] else None,
        "metadata": result["metadata"],
        "characters": len(text),
        "truncated": truncated,
        "text": text,
        "warnings": result["warnings"],
    }
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    return EXIT_OK


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception as error:  # noqa: BLE001 - the message becomes the tool error
        fail(EXIT_INPUT, "the document could not be read: %s" % error)
