# Arabic multilingual retrieval: cross-lingual, translated queries, combined fusion

Recorded 2026-12-06 on the live V1 index. The corpus has no Arabic chunk
(`ar` documents: 0 of 528), so every Arabic question is a cross-lingual query
into French and English passages. This experiment measures how much of the
Arabic gap is the query language and how much is the retriever.

## Setup

| item       | value                                                              |
| ---------- | ------------------------------------------------------------------ |
| index      | `pharmeazor` (V1, 7,245 chunks, 7,147 model context notes)         |
| embedding  | `BAAI/bge-m3`, revision `5617a9f61b028005a4858fdac845db406aefb181` |
| reranker   | `BAAI/bge-reranker-v2-m3`                                          |
| fusion     | weighted RRF, `k=60`, dense/lexical/graph weights `1/1/1`          |
| pool       | `fusionCandidates=50`, `rerankCandidates=50`, `limit=12`           |
| dense scan | `hnswEfSearch=100`, `iterative_scan=strict_order`                  |
| other      | exact dedupe on, graph off, built-in Arabic glossary variants off  |

All five arms run the same code. The only difference is the query list that
reaches the fusion step.

| arm     | query variants                                 | rerank query        |
| ------- | ---------------------------------------------- | ------------------- |
| A-ar    | Arabic question only                           | Arabic question     |
| B-fr    | French translation only                        | French translation  |
| B-en    | English translation only                       | English translation |
| D-equal | Arabic + French + English, equal weight        | French translation  |
| D-half  | Arabic + French + English, translations at 0.5 | French translation  |

`D` fuses the three lists with RRF, deduplicates identical chunks, then reranks
the fused pool. The rerank query is held at the French translation so
`D-equal − B-fr` isolates the candidate-list effect, not a change of rerank
language.

## Translation

The ten Arabic questions were translated by hand into French and English. Drug
names, brand names, numeric doses, dosing intervals, and negation were checked
term by term. The source and the per-question notes are in
`translations-ar-v1.json`; the derived question and variant files are generated
by `packages/benchmark/scripts/build-arabic-variants.mjs`.

This is one translator's output, not a clinical document and not a
back-translated validation. The French translation uses the corpus vocabulary
(`DCI`, `RCP`, `posologie`); the English translation uses INN/SmPC vocabulary.

## Results (n = 10 Arabic questions)

| arm     | cand@20 | cand@50 |  R@1 |  R@5 | R@10 |   MRR | nDCG@10 |
| ------- | ------: | ------: | ---: | ---: | ---: | ----: | ------: |
| A-ar    |    60.0 |    60.0 | 20.0 | 50.0 | 50.0 | 0.325 |   0.369 |
| B-fr    |    60.0 |    90.0 | 40.0 | 60.0 | 70.0 | 0.481 |   0.533 |
| B-en    |    80.0 |    80.0 | 50.0 | 70.0 | 70.0 | 0.570 |   0.602 |
| D-equal |    80.0 |    90.0 | 40.0 | 60.0 | 70.0 | 0.498 |   0.546 |
| D-half  |    60.0 |    90.0 | 40.0 | 60.0 | 70.0 | 0.498 |   0.546 |

`cand@20` and `cand@50` are evidence-cluster recall over the fused candidate
pool before reranking. `R@k`, MRR, and nDCG@10 are over the reranked top 12.

Paired per-question deltas:

| contrast       |       cand@20 |       cand@50 |          R@10 |            MRR |
| -------------- | ------------: | ------------: | ------------: | -------------: |
| B-fr − A       |  +0.0 (1/1/8) | +30.0 (3/0/7) | +20.0 (2/0/8) | +0.156 (3/2/5) |
| B-en − A       | +20.0 (2/0/8) | +20.0 (2/0/8) | +20.0 (2/0/8) | +0.245 (4/1/5) |
| D-equal − A    | +20.0 (2/0/8) | +30.0 (3/0/7) | +20.0 (2/0/8) | +0.173 (3/1/6) |
| D-equal − B-fr | +20.0 (3/1/6) | +0.0 (0/0/10) | +0.0 (0/0/10) | +0.017 (1/0/9) |

Cells are mean delta in percentage points, then wins/losses/ties. With ten
questions, a single question moves a cell by 10 points; none of these
comparisons carries a useful confidence interval.

Per category for D-equal:

| category                       |   n | cand@20 | cand@50 |  R@10 |
| ------------------------------ | --: | ------: | ------: | ----: |
| dosage and numerical knowledge |   1 |   100.0 |   100.0 | 100.0 |
| contraindications and warnings |   2 |    50.0 |   100.0 | 100.0 |
| drug interactions              |   2 |   100.0 |   100.0 | 100.0 |
| trap and out of scope          |   2 |    50.0 |    50.0 |  50.0 |
| medication identification      |   2 |   100.0 |   100.0 |  50.0 |
| general medication knowledge   |   1 |   100.0 |   100.0 |   0.0 |

## What moved

- **Q-CAW-008 (absolute contraindications of ibuprofen).** A misses it at
  candidate@50. French finds it at rank 1; English misses the candidate;
  D-equal recovers the candidate at rank 21–50 and reranks the cluster to
  rank 1. This is the clearest cross-lingual rescue: the V1 chunk
  `MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0` is the over-packed
  indications/posology/contraindications chunk described in
  `docs/benchmark.md`. The French query is close enough to the French text to
  enter the pool; the Arabic query is not.
- **Q-TOS-008 (2 g paracetamol every 4 hours).** A misses the candidate; French
  and English reach it; D-equal reaches it and reranks it to rank 1. The trap
  question is answered by the same paracetamol indications chunk as Q-DNK-008.
- **Q-GMK-007 (ACE inhibitor mechanism).** A misses the candidate. French
  recovers it at 21–50 but the reranker leaves it outside the top 10; English
  finds it and reranks it to rank 1. D-equal has the candidate at rank ≤20 but
  the reranker still misses. This is a rerank failure shared with the English
  query, not a candidate failure.
- **Q-MID-008 (EXFORGE active substances).** Every arm has the candidate and
  every arm misses at R@10. The gold is the EXFORGE `dosage` chunk, which is a
  title/denomination fragment; the reranker does not put it in the top 10. This
  is a gold-label and rerank interaction, not a translation problem.
- **Q-TOS-009 (can the register replace the SmPC?).** No arm reaches the gold
  at candidate@50. The question is out of scope; whether the correct behaviour
  is abstention depends on how the answer generator treats it. It is counted as
  a retrieval miss here.

## Reading

1. **Query translation is the largest Arabic lever measured so far.** On the
   same index, the same chunking, and the same retriever, a French query raises
   evidence R@10 from 50% to 70% and candidate@50 from 60% to 90%; an English
   query reaches the same R@10 with a higher MRR (0.570).
2. **The combined arm matches the best single translation on the top-10
   metrics and improves candidate@20 over the French arm.** It recovers
   Q-CAW-008 and Q-TOS-008 while keeping the French result. It does not fix the
   two rerank failures (Q-MID-008, Q-GMK-007), which need a reranker or
   gold-label fix.
3. **Down-weighting the translations to 0.5 loses candidate@20 and changes
   nothing in the top 10.** The fused order shifts, but the cross-encoder
   returns the same top 10. At this n, the weight is not identifiable; keep the
   equal-weight arm as the recorded configuration.
4. **The Arabic gap is not only a dense-embedding gap.** The Arabic query does
   find some passages cross-lingually (Q-DNK-008, Q-DRI-008, Q-CAW-009,
   Q-DRI-009, Q-MID-009), but it loses four candidates that the translations
   recover. The fix is a query translation layer, not a deeper HNSW scan.

## Experiment C: translated chunks

Not run. The only local machine-translation model available on this host
(`Helsinki-NLP/opus-mt-fr-ar`) mistranslated `insuffisance rénale` as
`قصور الرئة` (pulmonary insufficiency) in a direct test, so its output was
rejected: embedding it would measure the translator's errors, not the
representation. A valid C needs a medical-grade translation of the eleven V1
gold chunks (or a larger sample) with the same name/number/negation checks as
the query translations, plus provenance from source chunk hash to translated
text. That belongs with the manual Groq pass, not with a general MT model.

The harness for C is the same `--variants` trace plus a translated-chunk index;
the missing input is the trusted translation, not the measurement code.

## Limits

- n = 10. Every per-category cell is one or two questions. The table is
  directional, not a population estimate.
- The V1 gold labels are over-packed chunks; Q-CAW-009 and Q-DRI-008 point at
  `indications`/`denomination` chunks that contain the answer only because V1
  merged sections. The V2 label-group gold is the better target once V2 notes
  exist.
- There is no Arabic document in the corpus, so this measures cross-lingual
  retrieval, not Arabic chunking or an Arabic index.
- The translation is one translator's output; a second translation and a
  back-translation are not recorded.
- The reranker is shared with the rest of the benchmark and was not
  re-validated for Arabic; two failures (Q-MID-008, Q-GMK-007) are rerank
  failures with the candidate present.

## Reproduction

```bash
# Translation inputs and variant files (deterministic)
node packages/benchmark/scripts/build-arabic-variants.mjs

# A: Arabic query, no built-in glossary expansion
POSTGRES_DB=pharmeazor RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- \
  --questions packages/benchmark/data/v2/experiments/arabic-multilingual/questions-ar.jsonl \
  --out packages/benchmark/data/v2/experiments/arabic-multilingual/trace-ar.jsonl \
  --identity chunk-identity-v1 --config-label arabic-crosslingual

# B: translated query (repeat for questions-ar-en.jsonl / variants-en.jsonl)
POSTGRES_DB=pharmeazor RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- \
  --questions packages/benchmark/data/v2/experiments/arabic-multilingual/questions-ar-fr.jsonl \
  --variants packages/benchmark/data/v2/experiments/arabic-multilingual/variants-fr.jsonl \
  --out packages/benchmark/data/v2/experiments/arabic-multilingual/trace-fr.jsonl \
  --identity chunk-identity-v1 --config-label arabic-query-translation-fr

# D: combined, equal variant weight
POSTGRES_DB=pharmeazor RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_QUERY_VARIANTS=false \
  RETRIEVAL_FUSION_VARIANT_WEIGHT=1 \
  bun run retrieval:trace:benchmark -- \
  --questions packages/benchmark/data/v2/experiments/arabic-multilingual/questions-ar.jsonl \
  --variants packages/benchmark/data/v2/experiments/arabic-multilingual/variants-combined.jsonl \
  --out packages/benchmark/data/v2/experiments/arabic-multilingual/trace-combined.jsonl \
  --identity chunk-identity-v1 --config-label arabic-combined-equal

# Reports and the summary with candidate@20 and per-category cells
bun run retrieval:report:v2 -- --trace .../trace-ar.jsonl \
  --gold packages/benchmark/data/v2/gold_evidence.jsonl \
  --questions .../questions-ar.jsonl --label arabic-ar --out .../report-ar.json
node packages/benchmark/scripts/arabic-report.mjs
```

The trace CLI now accepts `--questions` and `--variants`. The service accepts
explicit `queryVariants` and `rerankQuery` in `SearchOptions`, so a translation
layer can supply several variants without changing the retriever.

## Files

- `translations-ar-v1.json`: source translations and per-question checks.
- `questions-ar{,-fr,-en}.jsonl`: question files for each query language.
- `variants-{ar,fr,en,combined}.jsonl`: explicit query variants.
- `trace-{ar,fr,en,combined,combined-half}.jsonl`: recorded traces.
- `report-{ar,fr,en,combined,combined-half}.json`: report CLI output.
- `metrics.json`: overall, per-category, per-question, and paired summaries.
