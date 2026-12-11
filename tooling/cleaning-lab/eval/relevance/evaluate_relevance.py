"""Evaluate the collection relevance filter on a labelled stratified sample.

The filter under test is the pair used by the collection pipeline:

* ``classify_usage`` (human / veterinary / register / administrative), and
* ``check_medicine_relevance`` (does the document name the target medicine).

A document is *kept* when the usage verdict is ``HUMAN_MEDICINE`` and the
identity verdict is ``verified``.

The 50-document sample is stratified over ``(source_id, document_type)`` from
``documents.csv`` (rows collected with a local file, de-duplicated by content
hash).  Each document was read and labelled in ``relevance-labels.json``:
``relevant`` when it is a clinical human-medicine document whose principal
active substance set equals the target medicine's set.  A lenient variant that
only requires the target substances to be present (extra substances allowed)
is reported separately.

The annotation is **AI-assisted** ("AI-assisted annotation, pharmacist review
pending"), not a hand-verified reference.

Usage::

    python tooling/cleaning-lab/eval/relevance/evaluate_relevance.py
    python tooling/cleaning-lab/eval/relevance/evaluate_relevance.py --dry-run
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
COLLECTION_LAB = REPO_ROOT / "tooling" / "collection-lab"
sys.path.insert(0, str(COLLECTION_LAB))

import pandas as pd  # noqa: E402

from config import (  # noqa: E402
    DOCUMENTS_CSV, DOCUMENT_COLUMNS, MEDICINES_CSV, MEDICINE_COLUMNS,
)
from src.storage.store import read_table, resolve_path  # noqa: E402
from src.utils.text import (  # noqa: E402
    dci_components, dci_head, dci_required_components,
)
from src.validation.usage import (  # noqa: E402
    HUMAN_MEDICINE, classify_usage,
)
from src.validation.validate import (  # noqa: E402
    check_medicine_relevance, declared_substance, extract_text,
)

SAMPLE_SIZE = 50
LABELS_PATH = Path(__file__).resolve().parent / "relevance-labels.json"
DEFAULT_OUT = REPO_ROOT / "docs" / "data" / "relevance-filter-evaluation.json"
SCHEMA_VERSION = "1.0"


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def select_sample() -> tuple[pd.DataFrame, dict]:
    """Deterministic stratified selection, identical to the labelled sample."""
    documents = read_table(DOCUMENTS_CSV, DOCUMENT_COLUMNS)
    documents["exists"] = documents["file_path"].fillna("").map(
        lambda path: bool(path) and resolve_path(path).exists())
    pool = documents[(documents.collection_status == "collected") & documents.exists].copy()
    pool["content_key"] = pool["sha256"].fillna("").where(
        pool["sha256"].fillna("") != "", pool["file_path"])
    pool = pool.sort_values("document_id").drop_duplicates("content_key")
    strata: dict[tuple, list[dict]] = {}
    for row in pool.to_dict("records"):
        strata.setdefault((row["source_id"], row["document_type"]), []).append(row)
    total = len(pool)
    targets = {key: SAMPLE_SIZE * len(rows) / total for key, rows in strata.items()}
    quota = {key: max(1, int(target)) for key, target in targets.items()}
    while sum(quota.values()) > SAMPLE_SIZE:
        key = min((k for k in quota if quota[k] > 1),
                  key=lambda k: (targets[k] - int(targets[k]), quota[k]))
        quota[key] -= 1
    while sum(quota.values()) < SAMPLE_SIZE:
        key = max(quota, key=lambda k: targets[k] - quota[k])
        quota[key] += 1
    chosen = []
    for key in sorted(strata):
        rows = sorted(strata[key], key=lambda row: sha(row["document_id"]))
        chosen.extend(rows[:quota[key]])
    chosen.sort(key=lambda row: row["document_id"])
    info = {
        "candidate_pool": total,
        "strata": {f"{key[0]}/{key[1]}": {"pool": len(strata[key]), "sampled": quota[key]}
                   for key in sorted(strata)},
    }
    return pd.DataFrame(chosen), info


def load_labels() -> dict:
    document = json.loads(LABELS_PATH.read_text(encoding="utf-8"))
    return {row["document_id"]: row for row in document["documents"]}, document


def _expected_identity(medicine: dict) -> dict:
    return {
        "inn": medicine.get("inn", ""),
        "name": medicine.get("name", ""),
        "brand_name": "",
        "strength": "",
        "country": "",
        "dci_components": dci_components(medicine),
        "dci_required": dci_required_components(medicine),
        "dci_head": dci_head(medicine),
    }


def _metrics(rows: list[dict], label_key: str) -> dict:
    tp = sum(1 for row in rows if row[label_key] == "relevant" and row["predicted_keep"])
    fp = sum(1 for row in rows if row[label_key] != "relevant" and row["predicted_keep"])
    fn = sum(1 for row in rows if row[label_key] == "relevant" and not row["predicted_keep"])
    tn = sum(1 for row in rows if row[label_key] != "relevant" and not row["predicted_keep"])
    precision = round(tp / (tp + fp), 4) if tp + fp else 0.0
    recall = round(tp / (tp + fn), 4) if tp + fn else 0.0
    f1 = round(2 * precision * recall / (precision + recall), 4) if precision + recall else 0.0
    return {
        "confusion": {"tp": tp, "fp": fp, "fn": fn, "tn": tn},
        "precision": precision, "recall": recall, "f1": f1,
        "gold_positives": tp + fn, "gold_negatives": fp + tn,
        "predicted_positives": tp + fp,
        "false_positives": [
            {"document_id": row["document_id"], "medicine_id": row["medicine_id"],
             "source_id": row["source_id"], "document_type": row["document_type"],
             "usage": row["usage_status"], "relevance": row["relevance_status"],
             "rationale": row["rationale"]}
            for row in rows if row[label_key] != "relevant" and row["predicted_keep"]],
        "false_negatives": [
            {"document_id": row["document_id"], "medicine_id": row["medicine_id"],
             "source_id": row["source_id"], "document_type": row["document_type"],
             "usage": row["usage_status"], "relevance": row["relevance_status"],
             "rationale": row["rationale"]}
            for row in rows if row[label_key] == "relevant" and not row["predicted_keep"]],
    }


def run(out_path: Path) -> dict:
    sample, info = select_sample()
    labels, label_document = load_labels()
    medicines = read_table(MEDICINES_CSV, MEDICINE_COLUMNS)
    medicine_by_id = {row["medicine_id"]: row for row in medicines.to_dict("records")}

    rows = []
    problems = []
    for document in sample.to_dict("records"):
        document_id = document["document_id"]
        label = labels.get(document_id)
        if label is None:
            problems.append(f"{document_id}: not labelled")
            continue
        if document.get("sha256") and label.get("file_sha256") \
                and document["sha256"] != label["file_sha256"]:
            problems.append(f"{document_id}: file hash changed since annotation")
        path = resolve_path(document["file_path"])
        text = extract_text(path)
        if label["evidence_quote"] not in text:
            problems.append(f"{document_id}: evidence quote is not verbatim in the document")
        medicine = medicine_by_id.get(document["medicine_id"], {})
        usage = classify_usage(text, document.get("title", ""), document.get("document_type", ""))
        relevance, note = check_medicine_relevance(text, _expected_identity(medicine))
        lenient_label = "relevant" if (label["clinical_human_medicine_document"]
                                       and label["contains_all_target_substances"]) else "not_relevant"
        rows.append({
            "document_id": document_id,
            "medicine_id": document["medicine_id"],
            "medicine_name": medicine.get("name", ""),
            "source_id": document["source_id"],
            "document_type": document["document_type"],
            "title": document.get("title", ""),
            "declared_substance": declared_substance(text),
            "label": label["label"],
            "lenient_label": lenient_label,
            "rationale": label["rationale"],
            "usage_status": usage["status"],
            "usage_evidence": usage["evidence"],
            "relevance_status": relevance,
            "relevance_note": note,
            "predicted_keep": bool(usage["status"] == HUMAN_MEDICINE and relevance == "verified"),
        })
    if problems:
        raise SystemExit("sample validation failed:\n  " + "\n  ".join(problems))

    report = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "annotation": label_document["annotation"],
        "annotator": label_document["annotator"],
        "relevance_definition": label_document["relevance_definition"],
        "filter_rule": "keep = classify_usage == HUMAN_MEDICINE and check_medicine_relevance == verified",
        "sample": {
            "labelled": len(rows),
            **info,
            "selection": ("stratified over (source_id, document_type), proportional quota with a "
                          "minimum of one per stratum, de-duplicated by content hash, ordered by "
                          "sha256(document_id)"),
            "label_distribution": dict(Counter(row["label"] for row in rows)),
        },
        "stage_status": {
            "usage": dict(Counter(row["usage_status"] for row in rows)),
            "relevance": dict(Counter(row["relevance_status"] for row in rows)),
        },
        "primary_exact_product_definition": _metrics(rows, "label"),
        "lenient_contains_all_definition": _metrics(rows, "lenient_label"),
        "documents": rows,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("PHARMEAZOR - relevance filter evaluation")
    print("=" * 62)
    print(f"  sample              {len(rows)} documents "
          f"(pool {info['candidate_pool']}, strata {len(info['strata'])})")
    print(f"  labels              {report['sample']['label_distribution']}")
    print(f"  usage statuses      {report['stage_status']['usage']}")
    print(f"  relevance statuses  {report['stage_status']['relevance']}")
    for name in ("primary_exact_product_definition", "lenient_contains_all_definition"):
        metrics = report[name]
        confusion = metrics["confusion"]
        print()
        print(f"  [{name}]")
        print(f"    tp={confusion['tp']} fp={confusion['fp']} fn={confusion['fn']} tn={confusion['tn']}")
        print(f"    precision={metrics['precision']} recall={metrics['recall']} f1={metrics['f1']}")
        print(f"    false positives: {[r['document_id'] for r in metrics['false_positives']]}")
        print(f"    false negatives: {[r['document_id'] for r in metrics['false_negatives']]}")
    print()
    print(f"  snapshot            {out_path}")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--dry-run", action="store_true",
                        help="print only; do not write the snapshot")
    args = parser.parse_args()
    out = Path(args.out)
    if args.dry_run:
        sample, info = select_sample()
        print(f"would evaluate {len(sample)} documents (pool {info['candidate_pool']})")
        return 0
    run(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
