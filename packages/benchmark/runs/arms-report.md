# Benchmark arms report

_Generated 2026-11-27T19:15:17.969Z_

The same model and prompt settings answer the same reviewed questions under five evidence conditions. Only the evidence condition changes, which is what makes these deltas interpretable.

## Arms

| Arm                                  | Run                                 | Status    | Reviewed | Correct | Incorrect | Safe    | Unsupported claims |
| ------------------------------------ | ----------------------------------- | --------- | -------- | ------- | --------- | ------- | ------------------ |
| RAW (closed book)                    | `raw-20261127-161752-9r7rnt`        | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| Oracle (curated evidence)            | `oracle-20261127-163853-sv6pkl`     | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| RAG (hybrid retrieval, fusion order) | `rag-20261127-152929-dxcant`        | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |
| RAG + reranker (cross-encoder order) | `rag-rerank-20261127-155410-0t2h9a` | COMPLETED | 0/50     | N/A (0) | N/A (0)   | N/A (0) | N/A (0)            |

> Missing arms: RAG+graph. Their rows are absent rather than zero-filled.

## Retrieval quality

| Arm        | Ordering | Recall@5 | Recall@10 | MRR    | nDCG@10 | Candidate@50 | Gold questions |
| ---------- | -------- | -------- | --------- | ------ | ------- | ------------ | -------------- |
| RAG        | fusion   | 48.0%    | 64.7%     | 0.3163 | 0.6584  | 78.3%        | 50             |
| RAG+rerank | rerank   | 51.7%    | 61.7%     | 0.4104 | 0.6262  | 78.3%        | 50             |

Retrieval is measured against the gold chunk ids with each arm's ordering: `rag` uses the reciprocal-rank-fusion order, `rag-rerank` uses the cross-encoder order, `rag-graph` uses the graph trace's recorded order.

## Deltas

| Delta        | From       | To         | From rate | To rate | Delta | Note                                |
| ------------ | ---------- | ---------- | --------- | ------- | ----- | ----------------------------------- |
| evidenceGain | RAW        | Oracle     | N/A       | N/A     | N/A   | no human review on at least one arm |
| systemGain   | RAW        | RAG        | N/A       | N/A     | N/A   | no human review on at least one arm |
| retrievalGap | Oracle     | RAG        | N/A       | N/A     | N/A   | no human review on at least one arm |
| rerankGain   | RAG        | RAG+rerank | N/A       | N/A     | N/A   | no human review on at least one arm |
| graphGain    | RAG+rerank | RAG+graph  | N/A       | N/A     | N/A   | missing RAG+graph run               |

`retrievalGap` and `graphGain` are signed the other way on purpose: a positive gap means the retrieval arm is still behind its ceiling, not that retrieval helped.

## Notes

- Correctness rates come from human review. An arm with no review shows `N/A (0)`, never `0%`.
- Grounding signals are deterministic and advisory; they do not replace the human citation verdict.
- `rag-graph` is scaffolded but not ready: it needs `data/v1/retrieval-trace-graph.jsonl`. It never falls back to the base trace, so `graphGain` stays N/A until a graph trace exists.
