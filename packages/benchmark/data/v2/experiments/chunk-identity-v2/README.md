# chunk-identity-v2: chunking vs contextualization

Recorded 2026-12-06. This experiment separates two changes that the first V2
run had merged: the V2 section-aware chunker and the loss of model-written
context notes. It also records a gold-remap defect found while reading a total
miss, and the corrected numbers.

All three arms use the same retrieval code and the same environment:
`BAAI/bge-m3` (revision `5617a9f6…`), reranker `BAAI/bge-reranker-v2-m3`,
RRF `k=60` with weights `1/1/1`, `fusionCandidates=50`, `rerankCandidates=50`,
`limit=12`, exact dedupe on, query variants on, graph arm off,
`hnswEfSearch=100`, `iterative_scan=strict_order`.

## Arms

| arm      | index                       | chunking         | context prefix                              | trace                  |
| -------- | --------------------------- | ---------------- | ------------------------------------------- | ---------------------- |
| V1-model | `pharmeazor` (7,245 chunks) | V1 (published)   | 7,147 model notes + deterministic fallback  | `trace-v1-model.jsonl` |
| V1-det   | `pharmeazor_v1_det` (7,245) | V1, cloned       | deterministic document note for every chunk | `trace-v1-det.jsonl`   |
| V2-det   | `pharmeazor_v2` (20,332)    | V2 section-aware | deterministic document note for every chunk | `trace-v2-det.jsonl`   |

V1-det is a byte-for-byte clone of the V1 index with `contextualized_content`
rewritten to the deterministic note (`retrieval:recontextualize --mode
deterministic`), then re-embedded and the HNSW graph rebuilt. Chunk ids,
boundaries, and stored `content` are unchanged, so the V1 gold applies as-is.
This is the control the first V2 run was missing: V1-model vs V2-det confounded
chunking with a 7,147-note contextualization change.

## Gold

- V1 gold is frozen and untouched (`data/v1/gold_annotations.jsonl`).
- V2 gold is `gold_evidence-v2labels.jsonl`, construction
  `retrieval-gold-label-v1`, output hash `e85469c5…`.
- One evidence cluster per V1 label; every V2 descendant is a member, so a hit
  on any piece counts once. `exact_chunk_ids` carries all 208 descendants
  (39 V1 ids before), which is why exact-id recall is **not** comparable across
  chunkings.
- A V2 chunk inherits a label when the label body contains the chunk, the chunk
  contains the label body, a 160-character anchor at either chunk edge occurs
  in the label, or 90% of its 5-token shingles occur there. The edge anchor is
  the fix described below.

## Results (mean over 50 questions)

| metric                | V1-model |   V1-det | V2-det |
| --------------------- | -------: | -------: | -----: |
| evidence recall@1     |    28.67 |    12.67 |  11.00 |
| evidence recall@5     |    46.67 |    34.67 |  43.00 |
| evidence recall@10    |    62.67 |    42.67 |  51.33 |
| evidence MRR          |   0.4210 |   0.2538 | 0.2469 |
| evidence nDCG@10      |   0.4471 |   0.2678 | 0.3021 |
| candidate evidence@50 |    82.33 |    72.00 |  72.00 |
| rerank latency p50    | 2,125 ms | 1,914 ms | 941 ms |
| exact recall@10       |    56.67 |    35.67 |  18.32 |

Paired deltas:

| contrast                               | evidence@10 | 95% CI         | candidate@50 |
| -------------------------------------- | ----------: | -------------- | -----------: |
| V1-model − V1-det (notes, same chunks) |  **+20.00** | [+10.0, +31.0] |       +10.33 |
| V2-det − V1-det (chunking, same notes) |   **+8.67** | [−4.3, +21.7]  |         0.00 |

Per category, V2-det − V1-det on evidence@10: contraindications and warnings
0.17 → 0.50, drug interactions 0.56 → 0.72, general medication knowledge
0.21 → 0.50, medication identification 0.56 → 0.50, dosage 0.57 → 0.43,
traps 0.48 → 0.41. Per language: fr 42.8 → 53.9, ar 30.0 → 50.0,
en 55.0 → 45.0.

## Reading

1. **Contextualization is the dominant lever, not chunking.** Replacing 7,147
   model notes with the deterministic note on the _same_ V1 chunks costs 20.0
   points of evidence@10 and 10.3 points of candidate@50, with a paired CI that
   excludes zero. The first V2 run (V2-det vs V1-model) showed a 20-point loss
   and could not attribute it; this arm attributes it to the notes.
2. **With notes held constant, V2 chunking is neutral to slightly better.** It
   gains 8.7 points of evidence@10 and 8.3 of evidence@5, ties candidate@50 at
   72.0, and roughly halves rerank latency because the 12 selected chunks are
   shorter. At n=50 the evidence@10 interval still includes zero, so this is a
   favorable direction, not a proven win.
3. **The category pattern matches the chunking defect.** V1 over-packed
   sections, so contraindication and interaction text sat inside
   `indications` chunks. V2's clean section boundaries recover exactly those
   categories (+0.33 and +0.16) while dosage, which benefits from a large
   surrounding context window, loses 0.14.
4. **Exact-id recall must not be compared across chunkings.** One V1 label
   becomes 5.3 V2 ids on average (208/39). A retriever that returns one of them
   scores 1/5.3 on exact recall and 1/1 on evidence recall. The published V1
   exact number and the V2 exact number answer different questions.

## Defect found and fixed: whole-body containment dropped boundary parts

The first V2 gold (169 ids, mean 2.74 descendants) required every V2 body to be
a substring of the V1 label body. That is wrong at a part boundary. For
`Q-DRI-003` (clarithromycin + simvastatin), the answer sentence sits at the
start of `MED019__SRC_BDPM_FR__DOC001__rcp#interactions-0#2`, which continues
past the end of the V1 label, so it failed containment; the remap kept only
`#3`, which happens to be fully inside. The trace had `#2` at candidate rank 1
and reranked rank 5, yet the benchmark scored the question as a total miss.

The remap now accepts a chunk when a 160-character anchor at its start or end
occurs in the label, in addition to containment in either direction. That added
39 descendants and changed the V2 evidence@10 from 42.00 to 51.33. The pre-fix
V2 numbers are discarded; `report-v2-vs-v1det.json` is the corrected record.

## Reproduction

```bash
# V1 deterministic control (clone of the published index; never the original)
docker exec pharmeazor-postgres-1 psql -U postgres -d postgres \
  -c "CREATE DATABASE pharmeazor_v1_det TEMPLATE pharmeazor"
POSTGRES_DB=pharmeazor_v1_det bun run retrieval:recontextualize -- --mode deterministic
POSTGRES_DB=pharmeazor_v1_det bun run retrieval:trace:benchmark -- \
  --out packages/benchmark/data/v2/experiments/chunk-identity-v2/trace-v1-det.jsonl \
  --identity chunk-identity-v1 --config-label v1-deterministic

# V2 deterministic arm
POSTGRES_DB=pharmeazor_v2 bun run retrieval:trace:benchmark -- \
  --out packages/benchmark/data/v2/experiments/chunk-identity-v2/trace-v2-det.jsonl \
  --identity chunk-identity-v2 --config-label v2-deterministic

# Gold and reports
POSTGRES_DB=pharmeazor_v2 bun run retrieval:gold:v2:remap
bun run retrieval:report:v2 -- \
  --trace packages/benchmark/data/v2/experiments/chunk-identity-v2/trace-v2-det.jsonl \
  --gold packages/benchmark/data/v2/gold_evidence-v2labels.jsonl \
  --baseline packages/benchmark/data/v2/experiments/chunk-identity-v2/trace-v1-det.jsonl \
  --baseline-gold packages/benchmark/data/v2/gold_evidence.jsonl \
  --label v2-deterministic --out packages/benchmark/data/v2/experiments/chunk-identity-v2/report-v2-vs-v1det.json
```

Both traces were recorded with `RETRIEVAL_GRAPH_ENABLED=false` and
`RETRIEVAL_QUERY_VARIANTS=true`. `retrieval:gold:v1:snapshot` froze the V1 label
text; `gold-v2-chunk-map.jsonl` records the per-label method and per-chunk match
method, so the mapping is auditable line by line.

## V2 with model notes (2026-12-08)

V2-model is `pharmeazor_v2` with the 20,328 repaired model notes
(`notes-v2.jsonl`), recorded with query variants on, dedupe on and the graph
off. Every cell below uses the same 50 questions and each index's own evidence
gold.

| arm      | context prefix                         | evidence@10 |    MRR | nDCG@10 | candidate@50 |      p50 |
| -------- | -------------------------------------- | ----------: | -----: | ------: | -----------: | -------: |
| V1-model | 7,147 model notes (bilingual, 117 w)   |      62.67% | 0.4477 |  0.4683 |       82.33% | 2,125 ms |
| V1-det   | deterministic                          |      42.67% | 0.2538 |  0.2678 |       72.00% | 1,914 ms |
| V2-det   | deterministic                          |      51.33% | 0.2469 |  0.3021 |       72.00% |   941 ms |
| V2-model | 20,328 model notes (monolingual, 37 w) |      43.00% | 0.3031 |  0.3242 |       65.33% |   925 ms |

The chunker is not the regression: V2-det beats V1-det by 8.67 pp evidence@10.
The notes invert. On V1 they add 20.00 pp over deterministic notes; on V2 they
cost 8.33 pp (paired) while rank-1 recall and MRR improve. The V1 notes are
bilingual FR+EN; the V2 notes are monolingual. Note vocabulary found in the
note's own chunk is 0.345 for V1 and 0.429 for V2, so the V2 notes are not less
grounded.

Fusion cells on the same V2 index and gold (all graph off, dedupe on,
variants on):

| cell              | candidate@50 | evidence@10 |    MRR | nDCG@10 |
| ----------------- | -----------: | ----------: | -----: | ------: |
| weights 1:1, k=60 |       65.33% |      43.00% | 0.3031 |  0.3242 |
| weights 2:1, k=60 |       74.00% |      44.67% | 0.3001 |  0.3274 |
| weights 2:1, k=10 |       71.00% |      46.67% | 0.3036 |  0.3346 |
| weights 2:1, k=5  |       71.00% |      44.67% | 0.3007 |  0.3280 |
| weights 1:2, k=60 |       45.00% |      35.00% | 0.2547 |  0.2732 |
| fusion 100        |       65.33% |      44.00% | 0.2997 |  0.3265 |

Dense only reaches 72.00% candidate@50 / 44.67% evidence@10, sparse only 43.00%
/ 33.00%, and the graph arm 63.67% / 39.00% (MRR 0.0214 below hybrid, paired CI
excluding zero). BM25 is not the problem: equal weights were. A 100-candidate
pool holds 79.00% of the evidence, but the reranker does not convert the extra
depth. The same 2:1 weight also improves the V1 index (evidence@10 62.67% to
66.67%, MRR +0.0052 with a CI excluding zero), so it is a candidate default,
not a V2-only setting.

## Open

- Note profile: V2-model still trails V2-det on evidence@10. The next notes
  pass should match the profile that worked on V1 (longer, bilingual) and be
  A/B-tested on a sample before regenerating all 20k.
- `provenance.json` names `opencode/subq-savant-1.4-free` as the note
  generator and needs the owner's sign-off before it is published.
- Fusion 2:1 (with k=10) is measured but not the default. Adopting it means
  re-baselining the committed V1 CI trace in the same change.
- No Arabic source document exists in either index (fr 4,605 / en 2,640 in V1),
  so the `ar` rows measure cross-lingual retrieval into fr/en, not Arabic
  chunking.
- n=50 with 39 labelled passages; treat per-category cells as directional.
