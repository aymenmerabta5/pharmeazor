# RAG baseline and corpus report

Measured 2026-11-24/25, with the hybrid measurement added 2026-11-29 and the
graph 2x2 added later. This report answers three questions with evidence from
this repository: what the corpus contains, how the current retrieval stack
performs, and which enhancements actually exist.

The short version: the corpus has 454 verified source rows from five contributing
sources, including two official Algerian sources. The offline lexical baseline is
committed and reproducible. Contextual retrieval and a reranker are implemented.
A deterministic Neo4j projection of the register is the third retrieval arm and
is on by default. The dense arm is indexed and measured: the hybrid path has a
labelled 50-question measurement on both exact ids and byte-identical evidence
clusters (§Hybrid measurement), and the graph arm is scored in the same 2x2
(§Graph arm scored 2x2). No LLM-as-a-Judge was used anywhere in this
measurement.

## Sources

Counts are the committed snapshot in `docs/data/corpus-funnel.json`: verified
source rows (`relevance_status=verified`) from
`tooling/collection-lab/data/metadata/documents.csv`, which already includes the
40 `PHARMNET_CATALOG` register rows. The source policy and collection methods come
from `tooling/collection-lab/config.yaml`; authority levels and identities come
from that canonical registry, with
`tooling/collection-lab/data/metadata/sources.csv` as its derived cache. The
`documents.csv`
artifacts are gitignored and can drift after a new collection; the committed
JSON is the count this report cites.

| Source             | Type                                        | Authority | Jurisdiction  | Language | Verified rows | Collection method                  | Collected  | Role                            |
| ------------------ | ------------------------------------------- | --------- | ------------- | -------- | ------------: | ---------------------------------- | ---------- | ------------------------------- |
| `ANPP_RCP`         | Official Algerian agency (ANPP)             | 1         | Algeria       | fr       |            36 | Automated HTTP requests, 3 s delay | 2026-11-20 | Algerian SmPC (RCP)             |
| `SANTE_MSP`        | Official Algerian Ministry of Health        | 1         | Algeria       | fr       |            39 | Manual download of the list page   | 2026-11-20 | Algerian nomenclature           |
| `PHARMNET_CATALOG` | Algerian professional catalogue (secondary) | 4         | Algeria       | fr       |            40 | Automated API                      | 2026-11-21 | Pharm'Net public catalogue      |
| `BDPM_FR`          | Foreign institutional (French MoH)          | 3         | France        | fr       |           190 | Automated HTTP requests, 3 s delay | 2026-11-20 | French SmPC and nomenclature    |
| `DAILYMED`         | Foreign institutional (US NLM/FDA)          | 3         | United States | en       |           149 | Automated HTTP requests, 3 s delay | 2026-11-20 | US FDA approved labelling (SPL) |
| **Total**          |                                             |           |               |          |       **454** |                                    |            |                                 |

Coverage against the project rule "at least three sources, including one
official source" is **39 of 40 medicines at the collection-row level**: the
`MED028` (nifédipine) `SANTE_MSP` row is `MANUAL`, so it is not counted among the
39 verified rows. The cleaned corpus still covers all 40 medicines: the shared
Ministry of Health nomenclature workbook is parsed for every one of them, and
the manifest carries `MED028__SRC_SANTE_MSP__NOMENCLATURE` at authority 1
alongside its `BDPM_FR`, `DAILYMED` and `PHARMNET_CATALOG` documents. `MED012`
(néfopam) likewise reaches three sources and has one official source
(`SANTE_MSP`).

Seven additional `BDPM_FR` rows were marked `needs_review` and two were
rejected; they are excluded from the verified count. The collection table also
contains `REVIEW_REQUIRED`, `MANUAL` and `no_results` rows that never became
verified documents. The corpus used for retrieval is the cleaner's
`manifest.jsonl`, which at measurement time held 528 clean documents; the
454 figure is the source-verification count, not the indexed-document count.

## Test set

The committed selection is
`tooling/cleaning-lab/eval/fixtures/rag_baseline_selection.jsonl`:

- **20 questions**: 15 in-corpus and 5 genuinely out-of-corpus.
- **Languages**: French 8, English 6, Arabic 6.
- **In-corpus categories**: general medication knowledge 3, medication
  identification 3, dosage and numerical knowledge 3, contraindications and
  warnings 2, drug interactions 2, trap/out-of-scope 2.
- **Out-of-corpus ingredients**: semaglutide, pembrolizumab, insulin glargine,
  goserelin, rosuvastatin. The evaluator verifies that none of their tokens
  occur in the corpus, so these are not benchmark "trap" rows mislabelled as
  out-of-corpus.
- **In-corpus rows carry only a benchmark id.** Question text and gold labels
  are read at run time from the signed-off benchmark v1
  (`packages/benchmark/data/v1/questions.jsonl` and
  `gold_annotations.jsonl`); there is no second copy to drift. The fixture
  manifest freezes the SHA-256 of both benchmark files, and the evaluator
  refuses to run if either hash changed, if a gold chunk is absent from the
  corpus, or if an out-of-corpus ingredient appears in the corpus. The five
  out-of-corpus rows stay inline because they are unique to this selection.

The frozen corpus identity is in
`tooling/cleaning-lab/eval/fixtures/manifest.json`: 7,245 chunks, 528
artifacts, SHA-256 `4d7f61dbaea651c28dd18f00045bbb2e41c55f3d1efd6d20346c169a957ebccf`.
That is the exported artifact the baseline was measured on. It is the v1
production chunker output that is still indexed; the v2 chunker in `chunk.ts`
has not been re-indexed. See "Artifact status" below.

## Baseline results

The measurement is BM25 with the production tokenizer and constants
(`k1=1.2`, `b=0.75`, depth 50) over the exported chunks. Two modes are
reported: `raw_chunk` strips the model-written context note and indexes the
chunk body only; `contextual_chunk` indexes note plus body, which is the text
the production ingest worker embeds and tokenizes.

| Mode               | Recall@5 | Recall@10 | Recall@20 | Recall@50 | MRR@10 | nDCG@10 | Hit@10 | Zero-hit |
| ------------------ | -------: | --------: | --------: | --------: | -----: | ------: | -----: | -------: |
| `raw_chunk`        |   0.1667 |    0.1667 |    0.3000 |    0.3000 | 0.0933 |  0.1083 | 0.2000 |    10/15 |
| `contextual_chunk` |   0.3333 |    0.3667 |    0.3667 |    0.4333 | 0.1944 |  0.2361 | 0.4000 |     8/15 |

Contextual indexing therefore improves lexical Recall@10 by **+0.20**
(0.1667 → 0.3667) and MRR@10 by **+0.1011** on this set. This is the
before/after evidence that the context note is doing work, not just consuming
tokens.

Out-of-corpus behaviour on the same five questions:

| Mode               | Empty results | Absence-term leaks in top 10 | Mean top-1 score | Max top-1 score |
| ------------------ | ------------: | ---------------------------: | ---------------: | --------------: |
| `raw_chunk`        |           1/5 |                            0 |          18.8298 |         28.6887 |
| `contextual_chunk` |           1/5 |                            0 |          15.7577 |         25.0449 |

BM25 returns a scored list even when the corpus cannot answer the question, so
empty results are not a reliable abstention signal. A production abstention
threshold must be calibrated on a larger set; the raw BM25 score is not a
probability.

Reproduce with:

```bash
bun run --cwd tooling/cleaning-lab eval
```

The script writes the JSON and Markdown reports and then runs `oxfmt` over them,
so the committed results always pass `format:check`.

Outputs are committed at
`tooling/cleaning-lab/eval/results/rag_baseline_baseline.{json,md}`.

## Enhancement status

| Enhancement          | Exists? | Evidence                                                                                                                        | Measured here?              |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Contextual retrieval | Yes     | `packages/api/src/workers/retrieval/contextualize.ts`; notes consumed by `ingest.ts`; `docs/RETRIEVAL.md` §Contextual retrieval | Yes, lexical and hybrid     |
| Reranker             | Yes     | `packages/api/src/adapters/retrieval/reranker.ts`, `BAAI/bge-reranker-v2-m3` over TEI `/rerank`                                 | Yes, hybrid 50-question set |
| Graph retrieval      | Yes     | `docs/KG.md`; `packages/modules/src/retrieval/kg/graph/`; `packages/api/src/adapters/retrieval/graph*.ts`                       | Yes, scored 2x2             |
| Dense/hybrid arm     | Yes     | `packages/api/src/adapters/retrieval/precomputed.ts` + pgvector schema; 7,245 chunks on `BAAI/bge-m3`                           | Yes, hybrid 50-question set |

The lexical numbers above are the 20-question baseline. The 50-question hybrid
measurement below is the labelled quality score for dense + lexical + rerank; the
graph arm is scored separately in the 2x2.

## Hybrid measurement (2026-11-29)

Measured on the live index: 7,245 chunks, `BAAI/bge-m3` embeddings,
`BAAI/bge-reranker-v2-m3` over TEI, graph arm disabled so the hybrid and
rerank contributions stay attributable. Default runtime configuration
(`RETRIEVAL_DEDUPE=true`, `RETRIEVAL_QUERY_VARIANTS=false`), 50 questions
(fr 30, en 10, ar 10), 61 labelled references, 39 unique gold chunk ids.

Two ground truths are reported. `exact` scores the labelled legacy chunk ids.
`evidence` scores the V2 clusters: chunks whose normalized raw text is
byte-identical to the labelled passage and whose artifact or medicine ids
overlap it. `candidate@50` is measured on the fused candidate list before the
12-chunk result limit, so it separates "the arm never found it" from "the
ordering lost it".

| Metric (rerank order) | Exact ids | Evidence clusters |
| --------------------- | --------: | ----------------: |
| candidate recall@50   |    80.33% |            80.33% |
| recall@1              |    22.67% |            30.67% |
| recall@5              |    42.67% |            50.67% |
| recall@10             |    54.67% |            62.67% |
| MRR                   |    0.3677 |            0.4477 |
| nDCG@10               |    0.3883 |            0.4683 |
| precision@10          |     6.40% |             7.20% |

After the mirrored-chunk correction, the candidate columns coincide for this
gold set: each evidence cluster has one exact chunk id, and no chunk id belongs
to multiple clusters. The earlier 89.33% evidence value double-counted mirrored
chunks.

Per language, rerank order, evidence ground truth:

| Language |   n | evidence R@10 | evidence MRR | candidate evidence R@50 |
| -------- | --: | ------------: | -----------: | ----------------------: |
| fr       |  30 |        62.78% |       0.4826 |                  88.89% |
| en       |  10 |        75.00% |       0.4658 |                  75.00% |
| ar       |  10 |        50.00% |       0.3250 |                  60.00% |

Latency over the 50 questions: mean 2,236 ms, p50 2,257 ms, p95 2,859 ms, max
2,975 ms, dominated by the reranker over 50 candidates.

### Reranking is a trade, not a free lift

The same 50 candidates are scored twice: in fusion order and in rerank order.
This is the wider-pool view. It differs from the 12-passage ordering comparison
in [`benchmark.md`](./benchmark.md), where both orderings reorder the same
reranker-selected passages. Reranking raises early precision and MRR and
_lowers_ recall at 10, because it demotes some relevant passages below the
window:

| Metric             | Fusion | Rerank | Delta (95% bootstrap CI)   | W/L/T    |
| ------------------ | -----: | -----: | -------------------------- | -------- |
| evidence recall@1  | 16.00% | 30.67% | +14.67 pp [+2.33, +27.67]  | 11/3/36  |
| evidence recall@5  | 48.00% | 50.67% | +2.67 pp [−11.00, +16.00]  | 8/6/36   |
| evidence recall@10 | 66.67% | 62.67% | −4.00 pp [−11.00, +1.00]   | 1/3/46   |
| evidence MRR       | 0.3305 | 0.4477 | +0.1172 [+0.0127, +0.2210] | 16/12/22 |
| evidence nDCG@10   | 0.3945 | 0.4683 | +0.0738 [−0.0057, +0.1509] | 16/12/22 |

The reranker wins the top of the list and loses the tail of the window. With 12
passages handed to the generator, that tail is still in context, so the net
effect is positive; it would not be if only the top 5 were used. Recall@1 and
MRR now exclude zero, but the nDCG interval still includes it at n=50, so the
direction is measured and the magnitude is not a significance claim.

Duplicate-artifact crowding falls with the default dedupe: distinct artifacts in
the top 12 average 8.34 of 12, no two slots carry the same evidence cluster, and
the largest single-artifact share is 21.00%. Before dedupe the same figures were
8.38 and 0.10 duplicate evidence slots per question.

### Two retrieval flags

`RETRIEVAL_DEDUPE` and `RETRIEVAL_QUERY_VARIANTS` were measured as a 2x2. The
table and the decision rule are in `docs/RETRIEVAL.md` §Evaluation. In short:
dedupe is on (it removes the duplicate slot and adds 2.0 pp evidence recall at
10), and Arabic query variants are off (they add candidate recall but halve
Arabic MRR). Dedupe's 5.0 pp exact-ID cost is real: on four questions the
surviving twin carries a different context note, the cross-encoder scores that
note lower, and the exact id leaves the top 10. Collapsing after reranking was
measured and is worse (exact R@10 51.67%), so the shipped order stands with a
known cost.

### Remaining ceiling

48 of 61 references (78.69% micro) reach candidate@50 under the current
defaults, across 12 questions. The same 13 references miss under both ground
truths, so V2 clusters do not widen candidate reach here — they raise the top-10
result, not the candidate set. Measured at depth 1000, four sit at dense rank
49–99, five at 158–208, and four at 964 or absent from both arms. Arm depth does
not fix the middle band: a dense rank of 49 scores `1/109` in RRF and stays
below dozens of lexical hits, which is why the 150-candidate run tripled latency
without adding a candidate. The lever is per-arm match quality.

### Reproducibility of the trace

The retrieval trace is the fixture the gate replays, and recording one is stable
at the metric level. Two measured caveats, both in `docs/RETRIEVAL.md`
§Reproducibility:

- The lexical arm had no `ORDER BY` tiebreak and returned the same set in four
  different orders across four runs. Both arms now tie-break on `chunk_id`; the
  dense arm still uses the HNSW index.
- TEI's reranker is non-deterministic at up to `1.6e-4` for byte-identical
  input. Re-recording the default cell reordered 7 of 50 questions and moved
  every reported metric by 0.00 pp, because only equally irrelevant neighbours
  swapped.

Reproduce:

```bash
bun run stack:verify
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- --out packages/benchmark/data/v2/experiments/dedupe.jsonl
bun run retrieval:report:v2 -- --trace packages/benchmark/data/v2/experiments/dedupe.jsonl \
  --out packages/benchmark/data/v2/experiments/report-dedupe.json --label dedupe
```

The graph-on twin, paired against that trace:

```bash
RETRIEVAL_GRAPH_ENABLED=true RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- --out packages/benchmark/data/v2/experiments/graph-dedupe.jsonl
bun run retrieval:report:v2 -- --trace packages/benchmark/data/v2/experiments/graph-dedupe.jsonl \
  --baseline packages/benchmark/data/v2/experiments/dedupe.jsonl \
  --out packages/benchmark/data/v2/experiments/report-graph-dedupe.json --label graph-dedupe
```

### Graph arm scored 2x2

The graph arm is now scored on the same 50 questions, not only probed. With
dedupe held fixed, graph-on evidence R@10 is 64.67% against 62.67% (dedupe) and
64.67% against 60.67% (control); evidence MRR is 0.4512 and 0.4525. The paired
per-question intervals reach zero in both cells, and no cell moves rank 1.
Only one evidence cluster in 50 is genuinely graph-supplied (`Q-TOS-009`, ar),
and it is a register row on a metadata question where any row is equivalent; two
more are RRF reshuffles, and one English cluster is lost under dedupe because
the graph changes which duplicate twin survives. So the graph shows no measured
clinical-evidence gain on this set. The full table, the intervals and the
per-question attribution are in `docs/RETRIEVAL.md` §Graph arm 2x2. The graph
list competes for the same 50 fused slots, so it cannot widen the rerank pool; a
reserved-slot design is unmeasured.

## Graph arm live check

This is the behavioural probe behind the scored 2x2 above: it shows which
entities the graph resolves, not what the metrics are. Run 2026-11-28 against the
local Neo4j projection (3,164 nodes / 14,821 edges) and the 7,245-chunk corpus,
with TEI embeddings and reranker running. The probe compared the composed service
with the graph arm on and off.

| Query                            | Graph anchors                                                              | Observed result                                                                                                             |
| -------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `Doliprane 1000 posologie`       | `doc:MED001__SRC_ANPP_RCP__DOC002`, `product:*` → MED001                   | Resolves the brand to the ANPP RCP dossier; top-5 unchanged                                                                 |
| `Augmentin`                      | 6 `product:*` anchors, every one → MED013 + MED014                         | Alias layer marks the brand ambiguous and does not expand; the graph is the only arm that connects both dossiers            |
| `antibiotique pour une angine`   | 6 `class:J01*` anchors → MED013, MED015–MED017, MED019, MED022             | Class traversal returns the antibiotic dossiers; top-5 unchanged                                                            |
| `antibiotique`                   | same 6 `class:J01*` anchors                                                | Adds a graph-only MED023 package chunk at rank 5                                                                            |
| `anti-inflammatoire mal de dent` | 6 `class:M01*` anchors → MED002, MED003, MED004, MED005, MED007, MED008    | Adds a graph-only MED003 pharmacodynamics chunk to the top-5                                                                |
| `antihypertenseur`               | 6 `class:C02/C03/C07*` anchors → MED035–MED040                             | Class traversal returns the antihypertensive dossiers; top-5 unchanged                                                      |
| `Saidal`                         | holder `org:*` → `product:*` across MED001, MED002, MED003, MED013, MED030 | Holder traversal adds a graph-only MED030 SANTE MSP nomenclature chunk to rank 2                                            |
| `suppositoire`                   | `doc:*` → MED001/MED008, `product:*` → MED003                              | Dose-form traversal reaches the suppository dossiers; top-5 unchanged                                                       |
| `traitement de l'hypertension`   | none                                                                       | The ontology has no indication edge; the graph correctly abstains                                                           |
| `metformine`, `ventoline`        | none                                                                       | Out-of-corpus controls produce no anchors                                                                                   |
| Arabic queries                   | none                                                                       | No lexical candidates and no anchors; the corpus has no Arabic chunks, so only dense cross-lingual retrieval can contribute |

The first run exposed a real precision bug: `de` matched `acide`, `codéine` and
`hydrochlorothiazide`, and `mal` matched `MALEATE`, so `anti-inflammatoire mal de
dent` seeded antihypertensive products. Dropping function words and generic
section words from the graph seed (the lexical arm keeps them) changed those
anchors to the correct `M01*` NSAID classes. The regression tests are in
`packages/api/tests/retrieval-graph.test.ts`.

The probe also shows the remaining seed limitation: matching is a substring
test, so `doliprane` also seeds the `CODOLIPRANE` documents of MED011. That is a
related combination, not a wrong dossier, but it is a false positive a
token-boundary matcher would remove. It is documented in `KG.md` rather than
hidden by widening the stopword list.

This is evidence that the graph resolves entities, classes, dose forms and
holders. It is not a labelled precision/recall measurement, and it does not show
a lift on indication-only questions, which the graph contract does not model.

## Artifact status (baseline run)

At the time of the lexical baseline, the dense arm and the end-to-end vector
import were blocked by the artifact, not by the code. The local database has
since been embedded and imported (7,245 chunks on `BAAI/bge-m3`), which is what
the live probe queries. The R2 artifact remains the reproducible delivery path;
the notes below describe the baseline run, not the current local database.

- R2 previously contained no object under `embedding-lab/`. Direct probes for
  `embeddings/manifest.json`, `embeddings/chunks.jsonl`, `embeddings/vectors.npy`
  and `embeddings/run-report.json` returned HTTP 404, and a full bucket scan
  found 1,692 objects, none of them a `.npy`. The bucket now holds 1,707 remote
  objects, 13 of them under `embedding-lab/` (measured 2026-12-10;
  `docs/DATA.md` and `docs/data/bucket-manifest.json`).
- At the time of the baseline, no `vectors.npy` existed locally
  (`tooling/embedding-lab/output/` was absent). It is present now (7,245 rows on
  `BAAI/bge-m3`) but gitignored, so it is not a committed artifact.
- At the time of the baseline, the export and the production chunker agreed. A
  fresh `bun run retrieval:ingest:dry` on 2026-11-29 reported **528 documents and
  7,245 chunks**, 7,245 of them contextualized, zero fallback chunks, and the
  same 528 artifacts the export held. An earlier revision of this report
  claimed 6,955 chunks / 488 documents from the current chunker and concluded
  the export was stale; that figure does not reproduce and the conclusion is
  withdrawn. The artifact was in fact imported (7,245 chunks on
  `BAAI/bge-m3`), which is why the hybrid measurements below are possible.

The import path itself is implemented and tested against a synthetic
production-aligned artifact (random unit vectors, not BGE-M3 output): 488
documents, 6,955 chunks, one model revision, no missing vectors, no orphan
chunks, and a second run with `embeddedChunks=0` and `reusedChunks=6955`.
That proves the pipeline and the associations, not retrieval quality.

To make the R2 delivery path reproducible:

```bash
# 1. Re-export the embedding input from the current corpus and notes.
bun run retrieval:contextualize -- export --require-context

# 2. Generate BGE-M3 vectors (GPU; see tooling/embedding-lab/run.py and settings.py).
cd tooling/embedding-lab
python run.py embed

# 3. Upload the artifact under embedding-lab/.
python ../bucket_operations.py push --group embedding

# 4. Pull, validate, create the schema, import and postflight.
cd ../..
bun run retrieval:import:r2
```

`bun run retrieval:import:r2` now has the uploaded artifact to pull (13 objects
under `embedding-lab/`). It still fails closed with
`dataset 'embedding-output' is not complete in R2` when the marker is missing.
That is the intended behaviour: a missing marker must never import a partial tree.

## Limitations

- The in-corpus set has 15 questions. It is enough to detect a large
  contextual-retrieval effect and to catch regressions, not enough for
  fine-grained tuning or per-category conclusions.
- The 20-question set measures only the lexical arm. The 50-question set measures
  dense, fusion, rerank and the graph arm; no dedicated graph gold labels are
  committed.
- The graph probe is a behaviour check on 11 queries plus 4 entity queries. It
  proves the arm applies and resolves the right dossiers; the 50-question 2x2
  scores its retrieval effect. Neither is a dedicated graph precision/recall
  baseline: `tooling/cleaning-lab/eval/graph-gold/` remains an empty scaffold.
- The indexed corpus has no Arabic documents. The 10 Arabic questions in the
  50-question set are cross-lingual queries over French and English chunks
  (`retrieval_chunks.language` = `fr`/`en`). The tokenizer preserves Arabic, but
  the lexical arm returns zero candidates for five of the ten Arabic questions.
- The out-of-corpus set has five questions. It checks absence-term leakage and
  gives a score distribution, but it cannot calibrate an abstention threshold.
- The baseline uses the exported 7,245-chunk v1 corpus, which is still the
  selected index. The section-aware v2 chunker (`chunk-identity-v2`) was indexed
  separately for measurement (see [`benchmark.md`](./benchmark.md) §V2), not
  promoted, so absolute numbers will move when the production artifact is
  regenerated; the before/after contextual delta is the durable result.
