"""Apply the production corpus filters and print what survives.

This is the executable form of the funnel published in `docs/sources.md`. It is
read-only: it classifies the quarantine folder with the production
`classify_usage` predicate and recomputes the register `in_scope` flag, but it
never moves, deletes, or rewrites a corpus file. `--out` writes the filtered
document manifest for inspection.

The filters, in the order the corpus passes through them:

1. **40-medicine list** (`docs/data/medicines.csv`). A register row is in scope
   when the medicine matcher resolved it to one of the 40 ids; a collected
   document is in scope when its `medicine_id` is one of the 40.
2. **Veterinary quarantine**. `tooling/collection-lab/src/validation/usage.py`
   classifies a document as `VETERINARY` from decisive animal-use wording
   ("not for use in humans", "for use in horses only", ...). The two PDFs in
   `data/quarantine/` were removed this way and are outside the collected rows.
3. **Relevance review**. A `rejected` row is a wrong-drug file (the PDF
   declares a different medicine) and produces no document artifact.

Run from the repository root:

    python tooling/cleaning-lab/filter_corpus.py
    python tooling/cleaning-lab/filter_corpus.py --json
    python tooling/cleaning-lab/filter_corpus.py --out filtered-documents.json
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent.parent
COLLECTION_LAB = REPO_ROOT / "tooling" / "collection-lab"
CLEANING_OUTPUT = BASE_DIR / "output"
STRUCTURED = CLEANING_OUTPUT / "structured"
DOCUMENTS = COLLECTION_LAB / "data" / "metadata" / "documents.csv"
QUARANTINE = COLLECTION_LAB / "data" / "quarantine"
PUBLISHED_MEDICINES = REPO_ROOT / "docs" / "data" / "medicines.csv"
LAB_MEDICINES = COLLECTION_LAB / "data" / "input" / "medicines.csv"
BDPM_RAW = COLLECTION_LAB / "data" / ".cache" / "bdpm" / "CIS_bdpm.txt"


def read_csv(path: Path) -> list[dict[str, str]]:
    # utf-8-sig strips the BOM the structured exports carry on the first column.
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def require(path: Path) -> Path:
    if not path.exists():
        raise SystemExit(
            f"missing {path.relative_to(REPO_ROOT)}; run the collection and cleaning "
            "stages first (see docs/sources.md)"
        )
    return path


def split_ids(value: str | None) -> list[str]:
    if not value:
        return []
    for separator in (";", "|", ","):
        value = value.replace(separator, " ")
    return [part for part in value.split() if part]


def medicine_list() -> tuple[list[str], Path]:
    published = require(PUBLISHED_MEDICINES)
    ids = [row["medicine_id"] for row in read_csv(published)]
    if LAB_MEDICINES.exists():
        lab_ids = [row["medicine_id"] for row in read_csv(LAB_MEDICINES)]
        if lab_ids != ids:
            raise SystemExit(
                "docs/data/medicines.csv and the collection-lab input disagree on "
                "the 40-medicine list; reconcile them before filtering"
            )
    return ids, published


def load_usage() -> tuple[Any, Any, str]:
    """Import the production classifier rather than reimplementing its patterns."""
    if str(COLLECTION_LAB) not in sys.path:
        sys.path.insert(0, str(COLLECTION_LAB))
    from src.validation.usage import VETERINARY, classify_usage, document_text

    return classify_usage, document_text, VETERINARY


def filter_registers(medicines: list[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    known = set(medicines)

    for name in ("nomenclature_products", "pharmnet_products"):
        data = read_csv(require(STRUCTURED / f"{name}.csv"))
        kept = 0
        mismatches = 0
        unknown: set[str] = set()
        for row in data:
            ids = split_ids(row.get("medicine_ids"))
            expected = bool(ids)
            stored = (row.get("in_scope") or "").strip().lower() == "true"
            if stored != expected:
                mismatches += 1
            unknown.update(set(ids) - known)
            kept += expected
        if mismatches:
            raise SystemExit(
                f"{name}: {mismatches} rows disagree with in_scope = bool(medicine_ids)"
            )
        if unknown:
            raise SystemExit(f"{name}: medicine ids outside the 40 list: {sorted(unknown)}")
        rows.append(
            {
                "register": name,
                "raw_rows": len(data),
                "in_scope": kept,
                "removed": len(data) - kept,
                "reason": "no medicine id (outside the 40-medicine list)",
            }
        )

    bdpm = read_csv(require(STRUCTURED / "bdpm_cis.csv"))
    raw_rows = len(bdpm)
    if BDPM_RAW.exists():
        with BDPM_RAW.open(encoding="utf-8", errors="replace") as handle:
            raw_rows = sum(1 for line in handle if line.strip())
    unknown = {
        medicine for row in bdpm for medicine in split_ids(row.get("medicine_ids"))
    } - known
    if unknown:
        raise SystemExit(f"bdpm_cis: medicine ids outside the 40 list: {sorted(unknown)}")
    rows.append(
        {
            "register": "bdpm_cis",
            "raw_rows": raw_rows,
            "in_scope": len(bdpm),
            "removed": raw_rows - len(bdpm),
            "reason": "CIS rows for medicines outside the 40-medicine list",
            "unique_cis": len({row.get("cis") for row in bdpm if row.get("cis")}),
            "medicines": len(
                {
                    medicine
                    for row in bdpm
                    for medicine in split_ids(row.get("medicine_ids"))
                }
            ),
        }
    )
    return rows


def filter_documents(
    medicines: list[str],
    classify_usage: Any,
    document_text: Any,
    veterinary_status: str,
) -> tuple[dict[str, Any], list[str], list[dict[str, Any]]]:
    data = read_csv(require(DOCUMENTS))
    collected = [row for row in data if row["collection_status"] == "collected"]
    known = set(medicines)

    outside = [
        row for row in collected if (row.get("medicine_id") or "") not in known
    ]
    rejected = [
        row for row in collected if (row.get("relevance_status") or "") == "rejected"
    ]
    rejected_ids = {row["document_id"] for row in rejected}
    outside_ids = {row["document_id"] for row in outside}
    surviving = [
        row
        for row in collected
        if row["document_id"] not in rejected_ids
        and row["document_id"] not in outside_ids
    ]

    quarantined: list[dict[str, Any]] = []
    for path in sorted(QUARANTINE.rglob("*")):
        if not path.is_file():
            continue
        result = classify_usage(document_text(path), title=path.stem)
        quarantined.append(
            {
                "file": path.name,
                "status": result["status"],
                "confidence": result["confidence"],
                "evidence": result["evidence"],
            }
        )

    misclassified = [
        row for row in quarantined if row["status"] != veterinary_status
    ]
    if misclassified:
        raise SystemExit(
            "quarantine folder contains files the production predicate does not "
            f"classify as {veterinary_status}: "
            + ", ".join(f"{row['file']}={row['status']}" for row in misclassified)
        )

    summary = {
        "planned_rows": len(data),
        "collected": len(collected),
        "outside_medicine_list": len(outside),
        "rejected_wrong_drug": len(rejected),
        "surviving_rows": len(surviving),
        "quarantined_veterinary": quarantined,
    }
    removed = [
        {
            "document_id": row["document_id"],
            "medicine_id": row.get("medicine_id"),
            "reason": "outside the 40-medicine list",
        }
        for row in outside
    ] + [
        {
            "document_id": row["document_id"],
            "medicine_id": row.get("medicine_id"),
            "reason": "rejected: wrong drug",
            "notes": row.get("reviewer_notes", ""),
        }
        for row in rejected
    ]
    return summary, [row["document_id"] for row in surviving], removed


def markdown(data: dict[str, Any]) -> str:
    lines: list[str] = [
        f"Corpus filter: {data['medicines']['count']} medicines from "
        f"`{data['medicines']['source']}`.",
        "",
        "## Register rows",
        "",
        "| Register | Raw rows | In scope | Removed | Reason |",
        "| --- | ---: | ---: | ---: | --- |",
    ]
    for row in data["registers"]:
        lines.append(
            f"| {row['register']} | {row['raw_rows']:,} | {row['in_scope']:,} | "
            f"{row['removed']:,} | {row['reason']} |"
        )
    total = data["register_total"]
    lines.extend(
        [
            f"| **Total** | **{total['raw_rows']:,}** | **{total['in_scope']:,}** | "
            f"**{total['removed']:,}** | |",
            "",
            f"Register funnel: {total['raw_rows']:,} -> {total['in_scope']:,} rows "
            f"({total['removed'] / total['raw_rows']:.1%} removed).",
            "",
            "## Collected documents",
            "",
            f"- planned rows: {data['documents']['planned_rows']:,}",
            f"- collected: {data['documents']['collected']:,}",
            f"- outside the 40-medicine list: "
            f"{data['documents']['outside_medicine_list']:,}",
            f"- rejected wrong-drug: {data['documents']['rejected_wrong_drug']:,}",
            f"- surviving rows: {data['documents']['surviving_rows']:,}",
            "",
            "## Veterinary quarantine (outside the collected rows)",
            "",
            "| File | Status | Confidence | Evidence |",
            "| --- | --- | --- | --- |",
        ]
    )
    for row in data["documents"]["quarantined_veterinary"]:
        evidence = row["evidence"].replace("|", "\\|")
        lines.append(
            f"| `{row['file']}` | {row['status']} | {row['confidence']} | {evidence} |"
        )
    lines.extend(
        [
            "",
            f"Filtered corpus: {data['documents']['surviving_rows']:,} collected rows "
            "survive the document filters. The cleaning stage expands them into "
            "document artifacts; that count is not a 1:1 row count.",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="print JSON instead of Markdown")
    parser.add_argument(
        "--out",
        type=Path,
        help="write the surviving document ids and removed rows to this path",
    )
    args = parser.parse_args()

    medicines, medicines_path = medicine_list()
    classify_usage, document_text, veterinary_status = load_usage()
    registers = filter_registers(medicines)
    documents, surviving_ids, removed = filter_documents(
        medicines, classify_usage, document_text, veterinary_status
    )

    data = {
        "medicines": {
            "count": len(medicines),
            "source": medicines_path.relative_to(REPO_ROOT).as_posix(),
        },
        "registers": registers,
        "register_total": {
            "raw_rows": sum(row["raw_rows"] for row in registers),
            "in_scope": sum(row["in_scope"] for row in registers),
            "removed": sum(row["removed"] for row in registers),
        },
        "documents": documents,
    }

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(
            json.dumps(
                {"surviving_document_ids": surviving_ids, "removed": removed},
                indent=2,
                ensure_ascii=False,
            )
            + "\n",
            encoding="utf-8",
        )
        print(f"wrote {args.out}", file=sys.stderr)

    if args.json:
        print(json.dumps(data, indent=2, ensure_ascii=False))
    else:
        print(markdown(data), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
