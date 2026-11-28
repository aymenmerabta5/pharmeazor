"""Reproduce the retrieval-failure table in `docs/retrieval-failures.md`.

The benchmark trace is committed, so this script needs no database, no model,
and no network. It reports every question whose candidate list at 50 is missing
at least one gold passage, which is the population the reranker can no longer
repair.

Run from the repository root:

    python packages/benchmark/scripts/retrieval_failures.py
    python packages/benchmark/scripts/retrieval_failures.py --json
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DATA = BASE_DIR / "data" / "v1"


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def recall_at(ids: list[str], relevant: list[str], k: int) -> float:
    if not relevant:
        return 0.0
    top = set(ids[:k])
    return sum(1 for chunk_id in relevant if chunk_id in top) / len(relevant)


def rank_of(ids: list[str], chunk_id: str) -> int | None:
    try:
        return ids.index(chunk_id) + 1
    except ValueError:
        return None


def rrf_order(chunks: list[dict[str, Any]]) -> list[str]:
    """Mirror `orderTraceChunks(row, "fusion")`: RRF score desc, then rank."""

    def key(chunk: dict[str, Any]) -> tuple[int, float, int]:
        score = (chunk.get("scores") or {}).get("rrf")
        if isinstance(score, (int, float)) and math.isfinite(score):
            return (0, -float(score), int(chunk["rank"]))
        return (1, 0.0, int(chunk["rank"]))

    return [chunk["chunk_id"] for chunk in sorted(chunks, key=key)]


def collect() -> dict[str, Any]:
    questions = {row["question_id"]: row for row in read_jsonl(DATA / "questions.jsonl")}
    gold = {row["question_id"]: row for row in read_jsonl(DATA / "gold_annotations.jsonl")}
    trace = {row["question_id"]: row for row in read_jsonl(DATA / "retrieval-trace.jsonl")}

    rows: list[dict[str, Any]] = []
    for question_id, annotation in gold.items():
        trace_row = trace[question_id]
        candidates = list(dict.fromkeys(trace_row.get("candidate_chunk_ids") or []))
        chunks = sorted(trace_row["chunks"], key=lambda chunk: chunk["rank"])
        fusion = rrf_order(chunks)
        reranked = [chunk["chunk_id"] for chunk in chunks]
        relevant = list(annotation["relevant_chunk_ids"])
        missing = [chunk_id for chunk_id in relevant if chunk_id not in candidates[:50]]
        rows.append(
            {
                "question_id": question_id,
                "language": questions[question_id]["language"],
                "category": questions[question_id]["category"],
                "question": questions[question_id]["question"],
                "references": len(relevant),
                "missing_at_50": len(missing),
                "missing_chunk_ids": missing,
                "candidate_ranks": {
                    chunk_id: rank_of(candidates, chunk_id) for chunk_id in relevant
                },
                "fusion_ranks": {
                    chunk_id: rank_of(fusion, chunk_id) for chunk_id in relevant
                },
                "rerank_ranks": {
                    chunk_id: rank_of(reranked, chunk_id) for chunk_id in relevant
                },
                "candidate_recall_at_50": recall_at(candidates, relevant, 50),
                "fusion_recall_at_10": recall_at(fusion, relevant, 10),
                "rerank_recall_at_10": recall_at(reranked, relevant, 10),
            }
        )

    failures = [row for row in rows if row["missing_at_50"] > 0]
    total_refs = sum(row["references"] for row in rows)
    missing_refs = sum(row["missing_at_50"] for row in failures)
    return {
        "questions": len(rows),
        "references": total_refs,
        "macro_candidate_recall_at_50": sum(
            row["candidate_recall_at_50"] for row in rows
        )
        / len(rows),
        "macro_fusion_recall_at_10": sum(row["fusion_recall_at_10"] for row in rows)
        / len(rows),
        "macro_rerank_recall_at_10": sum(row["rerank_recall_at_10"] for row in rows)
        / len(rows),
        "rerank_better_questions": sum(
            1
            for row in rows
            if row["rerank_recall_at_10"] > row["fusion_recall_at_10"]
        ),
        "rerank_worse_questions": sum(
            1
            for row in rows
            if row["rerank_recall_at_10"] < row["fusion_recall_at_10"]
        ),
        "rerank_unchanged_questions": sum(
            1
            for row in rows
            if row["rerank_recall_at_10"] == row["fusion_recall_at_10"]
        ),
        "micro_candidate_recall_at_50": 1 - missing_refs / total_refs,
        "failure_questions": len(failures),
        "missing_references": missing_refs,
        "total_misses": sum(1 for row in failures if row["missing_at_50"] == row["references"]),
        "partial_misses": sum(
            1 for row in failures if row["missing_at_50"] < row["references"]
        ),
        "rows": sorted(failures, key=lambda row: (row["language"], row["question_id"])),
    }


def markdown(data: dict[str, Any]) -> str:
    lines = [
        f"{data['questions']} questions, {data['references']} gold references; "
        f"{data['failure_questions']} questions lose at least one reference before the "
        f"reranker ({data['total_misses']} lose all, {data['partial_misses']} lose some).",
        "",
        f"Candidate@50 macro = {data['macro_candidate_recall_at_50']:.4f}; "
        f"micro = {data['micro_candidate_recall_at_50']:.4f} "
        f"({data['missing_references']}/{data['references']} references missing).",
        "",
        f"Equal-depth Recall@10: fusion = {data['macro_fusion_recall_at_10']:.4f}; "
        f"reranked = {data['macro_rerank_recall_at_10']:.4f}. "
        f"The reranker improves {data['rerank_better_questions']}, "
        f"degrades {data['rerank_worse_questions']}, and leaves "
        f"{data['rerank_unchanged_questions']} unchanged.",
        "",
        "| Question | Lang | Category | Refs | Missing | Candidate@50 | Fusion@10 | Rerank@10 | Missing chunk ids |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for row in data["rows"]:
        lines.append(
            f"| {row['question_id']} | {row['language']} | {row['category']} | "
            f"{row['references']} | {row['missing_at_50']} | "
            f"{row['candidate_recall_at_50']:.2f} | {row['fusion_recall_at_10']:.2f} | "
            f"{row['rerank_recall_at_10']:.2f} | "
            f"{', '.join(row['missing_chunk_ids'])} |"
        )
    return "\n".join(lines) + "\n"


def main() -> int:
    # Arabic questions are part of the JSON payload; a cp1252 console cannot
    # encode them, so force UTF-8 output on Windows as well.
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
    if args.json:
        print(json.dumps(data, indent=2, ensure_ascii=False))
    else:
        print(markdown(data), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
