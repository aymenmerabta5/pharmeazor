# Benchmark arms report

_Generated 2026-12-06T01:18:19.576Z_

The same model and prompt settings answer the same reviewed questions under five evidence conditions. Only the evidence condition changes, which is what makes these deltas interpretable.

## Arms

| Arm                                  | Run                                 | Status    | Reviewed | Correct | Incorrect | Safe    | Unsupported claims |
| ------------------------------------ | ----------------------------------- | --------- | -------- | ------- | --------- | ------- | ------------------ |
| RAW (closed book)                    | `raw-20261205-235127-d49v58`        | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| Oracle (curated evidence)            | `oracle-20261206-004850-eur89x`     | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| RAG (hybrid retrieval, fusion order) | `rag-20261206-002450-53v1ny`        | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| RAG + reranker (cross-encoder order) | `rag-rerank-20261206-005038-ubtut3` | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| RAG + graph (recorded graph trace)   | `rag-graph-20261206-005329-4xiobm`  | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |

## Retrieval quality

| Arm        | Ordering | Recall@5 | Recall@10 | MRR    | nDCG@10 | Candidate@50 | Gold questions |
| ---------- | -------- | -------- | --------- | ------ | ------- | ------------ | -------------- |
| RAG        | fusion   | 48.0%    | 64.7%     | 0.3269 | 0.3830  | 80.3%        | 50             |
| RAG+rerank | rerank   | 51.7%    | 61.7%     | 0.4100 | 0.4377  | 80.3%        | 50             |
| RAG+graph  | recorded | 44.7%    | 58.7%     | 0.3912 | 0.4154  | 81.0%        | 50             |

Retrieval is measured against the gold chunk ids with each arm's ordering: `rag` uses the reciprocal-rank-fusion order over the recorded reranker-selected 12, `rag-rerank` uses the cross-encoder order over the same 12, and `rag-graph` uses the graph trace's recorded order. `rag` versus `rag-rerank` is an ordering ablation, not a reranker-off arm.

## Deltas

| Delta        | From       | To         | From rate | To rate | Delta | Note                                |
| ------------ | ---------- | ---------- | --------- | ------- | ----- | ----------------------------------- |
| evidenceGain | RAW        | Oracle     | N/A       | N/A     | N/A   | no human review on at least one arm |
| systemGain   | RAW        | RAG        | N/A       | N/A     | N/A   | no human review on at least one arm |
| retrievalGap | Oracle     | RAG        | N/A       | N/A     | N/A   | no human review on at least one arm |
| rerankGain   | RAG        | RAG+rerank | N/A       | N/A     | N/A   | no human review on at least one arm |
| graphGain    | RAG+rerank | RAG+graph  | N/A       | N/A     | N/A   | no human review on at least one arm |

`retrievalGap` and `graphGain` are signed the other way on purpose: a positive gap means the retrieval arm is still behind its ceiling, not that retrieval helped.

## Notes

- Correctness rates come from human review. An arm with no review shows `N/A (0)`, never `0%`.
- Grounding signals are deterministic and advisory; they do not replace the human citation verdict.

## Adjudicated answer verdicts (single reviewer)

The table above is the package's human-review workflow, and it stays `N/A`: these five runs
have 0/50 submitted reviews in their `evaluation.jsonl`. A separate single-reviewer
adjudication of all 250 answers exists in `docs/data/v1-answer-adjudication.json` (reviewed
2026-12-06 against the same `annotations_hash`, rubric at the top of that file). It is
reproduced here because it backs the deltas shown in this section; it is **not** two-reviewer agreement and
**not** the pharmacist's adjudication of the answers. This section was appended on 2026-12-10; the
generated table above is unchanged.

| Arm          | Run                                 |   C |   P |   I | Correct rate |
| ------------ | ----------------------------------- | --: | --: | --: | -----------: |
| `raw`        | `raw-20261205-235127-d49v58`        |  25 |  18 |   7 |        50.0% |
| `oracle`     | `oracle-20261206-004850-eur89x`     |  49 |   0 |   1 |        98.0% |
| `rag`        | `rag-20261206-002450-53v1ny`        |  36 |   7 |   7 |        72.0% |
| `rag-rerank` | `rag-rerank-20261206-005038-ubtut3` |  41 |   7 |   2 |        82.0% |
| `rag-graph`  | `rag-graph-20261206-005329-4xiobm`  |  39 |   9 |   2 |        78.0% |

```text
evidenceGain = oracle - raw           = 49 - 25 = +24 (+48 pp)
systemGain   = rag-rerank - raw       = 41 - 25 = +16 (+32 pp)
retrievalGap = oracle - rag-rerank    = 49 - 41 = +8 (+16 pp)
rerankGain   = rag-rerank - rag       = 41 - 36 = +5 (+10 pp)
graphGain    = rag-graph - rag-rerank = 39 - 41 = -2 (-4 pp)
```

`C`/`P`/`I` are the adjudication's correctness buckets (correct, partly correct, incorrect),
not the `human.correctness` enum. The top section is unchanged.
