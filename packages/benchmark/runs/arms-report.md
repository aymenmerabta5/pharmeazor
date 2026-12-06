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
