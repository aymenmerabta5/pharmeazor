"""Reproduce the source and corpus funnel published in `docs/sources.md`.

The collection and cleaning labs write their artifacts under gitignored
directories. This script reads those local artifacts and prints the funnel as
Markdown (default) or JSON (`--json`). It never downloads anything and never
writes into the corpus; the only optional write is `--write PATH`.

The production filters it reports are:

- `in_scope = bool(medicine_ids)` in `pipeline/structured.py`, after the
  `MedicineMatcher` has matched a register row against the 40-medicine list in
  `tooling/collection-lab/data/input/medicines.csv`. The published copy of that
  list is `docs/data/medicines.csv`; when both exist this script requires the
  ids to match, so the report cannot drift from the list the pipeline used.
- veterinary quarantine in `tooling/collection-lab/main.py` (`check-usage`),
  which moves a collected document to `data/quarantine/` and records it in
  `output/reports/summary.json` under `discovery.quarantined_out_of_corpus`.

Run from the repository root:

    python tooling/cleaning-lab/report_corpus_funnel.py
    python tooling/cleaning-lab/report_corpus_funnel.py --json
    python tooling/cleaning-lab/report_corpus_funnel.py --write docs/data/corpus-funnel.json
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent.parent
COLLECTION_DATA = REPO_ROOT / "tooling" / "collection-lab" / "data"
CLEANING_OUTPUT = BASE_DIR / "output"
STRUCTURED = CLEANING_OUTPUT / "structured"
MANIFEST = CLEANING_OUTPUT / "manifest.jsonl"
SUMMARY = CLEANING_OUTPUT / "reports" / "summary.json"
DOCUMENTS = COLLECTION_DATA / "metadata" / "documents.csv"
PUBLISHED_MEDICINES = REPO_ROOT / "docs" / "data" / "medicines.csv"
LAB_MEDICINES = COLLECTION_DATA / "input" / "medicines.csv"
BDPM_RAW = COLLECTION_DATA / ".cache" / "bdpm" / "CIS_bdpm.txt"
CHUNKS = REPO_ROOT / "tooling" / "embedding-lab" / "output" / "embeddings" / "chunks.jsonl"


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def split_ids(value: str | None) -> list[str]:
    if not value:
        return []
    for separator in (";", "|", ","):
        value = value.replace(separator, " ")
    return [part for part in value.split() if part]


def require(path: Path) -> Path:
    if not path.exists():
        raise SystemExit(
            f"missing {path.relative_to(REPO_ROOT)}; run the collection and cleaning "
            "stages first (see docs/sources.md)"
        )
    return path


def source_table(documents: list[dict[str, str]]) -> list[dict[str, Any]]:
    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in documents:
        grouped[row["source_id"]].append(row)

    rows: list[dict[str, Any]] = []
    for source_id in sorted(grouped):
        group = grouped[source_id]
        collected = [row for row in group if row["collection_status"] == "collected"]
        dates = sorted(row["collected_at"] for row in collected if row.get("collected_at"))
        rows.append(
            {
                "source_id": source_id,
                "planned": len(group),
                "collected": len(collected),
                "verified": sum(row["relevance_status"] == "verified" for row in group),
                "needs_review": sum(
                    row["relevance_status"] == "needs_review" for row in group
                ),
                "rejected": sum(row["relevance_status"] == "rejected" for row in group),
                "collection_status": dict(
                    sorted(Counter(row["collection_status"] for row in group).items())
                ),
                "methods": sorted(
                    {row["collection_method"] for row in group if row.get("collection_method")}
                ),
                "first_collected_at": dates[0] if dates else None,
                "last_collected_at": dates[-1] if dates else None,
            }
        )
    return rows


def register_table(medicines: list[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []

    for name in ("nomenclature_products", "pharmnet_products"):
        data = read_csv(require(STRUCTURED / f"{name}.csv"))
        in_scope = []
        for row in data:
            ids = split_ids(row.get("medicine_ids"))
            expected = bool(ids)
            actual = row.get("in_scope", "").strip().lower() == "true"
            if actual != expected:
                raise SystemExit(
                    f"{name}: in_scope mismatch for {row.get('product_uid')!r}: "
                    f"in_scope={actual}, medicine_ids={ids}"
                )
            unknown = sorted(set(ids) - set(medicines))
            if unknown:
                raise SystemExit(f"{name}: medicine ids outside the 40 list: {unknown}")
            if actual:
                in_scope.append(row)

        def types(selection: list[dict[str, str]]) -> dict[str, int]:
            return dict(
                sorted(
                    Counter(
                        (row.get("product_type") or "blank").strip() or "blank"
                        for row in selection
                    ).items()
                )
            )

        rows.append(
            {
                "register": name,
                "rows": len(data),
                "in_scope": len(in_scope),
                "product_type": types(data),
                "in_scope_product_type": types(in_scope),
                "medicines": len(
                    {medicine for row in data for medicine in split_ids(row.get("medicine_ids"))}
                ),
            }
        )

    bdpm = read_csv(require(STRUCTURED / "bdpm_cis.csv"))
    rows.append(
        {
            "register": "bdpm_cis",
            "rows": len(bdpm),
            "in_scope": len(bdpm),
            "unique_cis": len({row.get("cis") for row in bdpm if row.get("cis")}),
            "medicines": len(
                {medicine for row in bdpm for medicine in split_ids(row.get("medicine_ids"))}
            ),
        }
    )

    raw_lines = None
    if BDPM_RAW.exists():
        with BDPM_RAW.open(encoding="utf-8", errors="replace") as handle:
            raw_lines = sum(1 for line in handle if line.strip())
    for row in rows:
        row["raw_rows"] = raw_lines if row["register"] == "bdpm_cis" else row["rows"]
    return rows


def manifest_table() -> dict[str, Any]:
    rows = read_jsonl(require(MANIFEST))
    documents = [row for row in rows if row.get("artifact_type") == "document"]
    clean = [row for row in documents if row.get("status") == "clean"]
    duplicates = [row for row in documents if row.get("status") == "duplicate"]
    return {
        "manifest_rows": len(rows),
        "document_artifacts": len(documents),
        "clean_documents": len(clean),
        "duplicate_documents": len(duplicates),
        "structured_references": len(rows) - len(documents),
        "clean_by_source": dict(sorted(Counter(row["source_id"] for row in clean).items())),
        "clean_by_language": dict(sorted(Counter(row["language"] for row in clean).items())),
        "clean_by_type": dict(
            sorted(Counter(row["document_type"] for row in clean).items())
        ),
    }


def chunk_table() -> dict[str, Any] | None:
    if not CHUNKS.exists():
        return None
    chunks = read_jsonl(CHUNKS)
    languages = Counter(chunk.get("language") for chunk in chunks)
    sources = Counter()
    artifacts = set()
    for chunk in chunks:
        artifact = chunk.get("artifact_id", "")
        artifacts.add(artifact)
        if "__SRC_" in artifact:
            sources[artifact.split("__SRC_", 1)[1].split("__", 1)[0]] += 1
    return {
        "chunks": len(chunks),
        "artifacts": len(artifacts),
        "by_language": dict(sorted(languages.items())),
        "by_source": dict(sorted(sources.items())),
    }


def quarantine_table() -> list[str]:
    if not SUMMARY.exists():
        return []
    summary = json.loads(SUMMARY.read_text(encoding="utf-8"))
    discovery = summary.get("discovery") or {}
    return list(discovery.get("quarantined_out_of_corpus") or [])


def medicine_list() -> tuple[list[str], Path]:
    published = read_csv(require(PUBLISHED_MEDICINES))
    published_ids = [row["medicine_id"] for row in published]
    if LAB_MEDICINES.exists():
        lab_ids = [row["medicine_id"] for row in read_csv(LAB_MEDICINES)]
        if lab_ids != published_ids:
            raise SystemExit(
                "docs/data/medicines.csv and the collection-lab input disagree on "
                "the 40-medicine list; reconcile them before publishing the funnel"
            )
    return published_ids, PUBLISHED_MEDICINES


def collect() -> dict[str, Any]:
    documents = read_csv(require(DOCUMENTS))
    medicines, medicines_path = medicine_list()
    sources = source_table(documents)
    registers = register_table(medicines)
    manifest = manifest_table()
    chunks = chunk_table()
    quarantine = quarantine_table()

    collected = [row for row in documents if row["collection_status"] == "collected"]
    return {
        "generated_from": {
            "documents": DOCUMENTS.relative_to(REPO_ROOT).as_posix(),
            "medicines": medicines_path.relative_to(REPO_ROOT).as_posix(),
            "structured": STRUCTURED.relative_to(REPO_ROOT).as_posix(),
            "manifest": MANIFEST.relative_to(REPO_ROOT).as_posix(),
            "chunks": CHUNKS.relative_to(REPO_ROOT).as_posix() if chunks else None,
        },
        "medicines": len(medicines),
        "documents": {
            "planned_rows": len(documents),
            "collected": len(collected),
            "verified": sum(row["relevance_status"] == "verified" for row in collected),
            "needs_review": sum(
                row["relevance_status"] == "needs_review" for row in collected
            ),
            "rejected": sum(row["relevance_status"] == "rejected" for row in collected),
            "surviving": sum(
                row["relevance_status"] != "rejected" for row in collected
            ),
            "quarantined": quarantine,
        },
        "sources": sources,
        "registers": registers,
        "manifest": manifest,
        "chunks": chunks,
    }


def markdown(data: dict[str, Any]) -> str:
    lines: list[str] = []
    documents = data["documents"]
    lines.append(
        f"Register scope: {data['medicines']} medicines; "
        f"{documents['collected']} collected documents "
        f"({documents['verified']} verified, {documents['needs_review']} needs review, "
        f"{documents['rejected']} rejected; {documents['surviving']} survive); "
        f"{len(documents['quarantined'])} veterinary documents quarantined."
    )
    if documents["quarantined"]:
        lines.append("")
        lines.append("Quarantined as veterinary:")
        for name in documents["quarantined"]:
            lines.append(f"- `{name}`")
    lines.append("")
    lines.append("| Source | Planned | Collected | Verified | Needs review | Rejected | Method | Dates |")
    lines.append("| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |")
    for row in data["sources"]:
        dates = "-"
        if row["first_collected_at"]:
            dates = f"{row['first_collected_at'][:10]} to {row['last_collected_at'][:10]}"
        methods = ", ".join(row["methods"]) or "-"
        lines.append(
            f"| {row['source_id']} | {row['planned']} | {row['collected']} | "
            f"{row['verified']} | {row['needs_review']} | {row['rejected']} | "
            f"{methods} | {dates} |"
        )
    lines.append("")
    lines.append("| Register | Raw rows | In scope | Detail |")
    lines.append("| --- | ---: | ---: | --- |")
    for row in data["registers"]:
        if "product_type" in row:
            raw = ", ".join(f"{key} {value}" for key, value in row["product_type"].items())
            scoped = ", ".join(
                f"{key} {value}" for key, value in row["in_scope_product_type"].items()
            )
            detail = f"raw {raw}; in scope {scoped}"
        else:
            detail = f"{row['unique_cis']} unique CIS, {row['medicines']} medicines"
        lines.append(
            f"| {row['register']} | {row['raw_rows']} | {row['in_scope']} | {detail} |"
        )
    manifest = data["manifest"]
    lines.append("")
    lines.append(
        f"Manifest: {manifest['document_artifacts']} document artifacts "
        f"({manifest['clean_documents']} clean, {manifest['duplicate_documents']} duplicate) "
        f"plus {manifest['structured_references']} structured references."
    )
    lines.append("")
    lines.append("| Clean documents by source | Count |")
    lines.append("| --- | ---: |")
    for key, value in manifest["clean_by_source"].items():
        lines.append(f"| {key} | {value} |")
    if data["chunks"]:
        chunks = data["chunks"]
        lines.append("")
        lines.append(
            f"Indexed corpus: {chunks['chunks']} chunks over {chunks['artifacts']} artifacts; "
            f"languages {chunks['by_language']}."
        )
    return "\n".join(lines) + "\n"


def main() -> int:
    # Source names and document titles can carry non-cp1252 characters.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="print JSON instead of Markdown")
    parser.add_argument("--write", type=Path, help="write the JSON snapshot to this path")
    args = parser.parse_args()

    data = collect()
    if args.write:
        args.write.parent.mkdir(parents=True, exist_ok=True)
        args.write.write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        print(f"wrote {args.write}", file=sys.stderr)
    if args.json:
        print(json.dumps(data, indent=2, ensure_ascii=False))
    else:
        print(markdown(data), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
