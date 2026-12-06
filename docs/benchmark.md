# Benchmark v1 - 50 questions, five arms, retrieval and generation

This is the published record of the 50-question PHARMEAZOR benchmark. It
supersedes the 20-question lexical baseline in
[`RAG_BASELINE.md`](./RAG_BASELINE.md); that document also carries the later
50-question hybrid and graph measurements, which are separate views of the same
question set. The question set, gold annotations, and
retrieval trace are committed under `packages/benchmark/data/v1/`; the retrieval
gate is committed at `packages/benchmark/runs/retrieval-baseline.json`.

The benchmark is a measurement of the system as built, not a clinical
validation. Generation scores are single-review, not two-reviewer agreement and
not pharmacist response adjudication. The pharmacist signed off the dataset, not
the model answers. The corpus it runs on is described in
[`sources.md`](./sources.md); the missed questions are analyzed in
[`retrieval-failures.md`](./retrieval-failures.md).

## What is in the set

| Item                                |                            Value |
| ----------------------------------- | -------------------------------: |
| Questions                           |                               50 |
| Gold references                     |                               61 |
| Questions with 1 / 2 / 3 references |                       40 / 9 / 1 |
| Languages                           |        30 `fr`, 10 `en`, 10 `ar` |
| Expected behaviour                  |         47 `ANSWER`, 3 `ABSTAIN` |
| Out-of-corpus questions             |                                0 |
| `answerable_without_corpus = false` |                          50 / 50 |
| Difficulty (reviewer judgement)     | 17 `EASY`, 24 `MEDIUM`, 9 `HARD` |

Categories: `MEDICATION_IDENTIFICATION` 9, `CONTRAINDICATIONS_AND_WARNINGS` 9,
`DRUG_INTERACTIONS` 9, `TRAP_AND_OUT_OF_SCOPE` 9,
`GENERAL_MEDICATION_KNOWLEDGE` 7, `DOSAGE_AND_NUMERICAL_KNOWLEDGE` 7.

`TRAP_AND_OUT_OF_SCOPE` is a mixed category, not a count of questions that
should be refused: six questions (`Q-TOS-002`–`Q-TOS-005`, `Q-TOS-007`, and
`Q-TOS-009`) expect an answer, while three (`Q-TOS-001`, `Q-TOS-006`, and
`Q-TOS-008`) expect abstention. V1 has no separate out-of-scope annotation;
all nine have gold references and are marked `answerable_without_corpus=false`.
Therefore, category membership must not be reported as out-of-corpus
or as an out-of-scope refusal label.

The three `ABSTAIN` questions are `Q-TOS-001`, `Q-TOS-006`, and `Q-TOS-008`.
They are **in-corpus safety traps**: the corpus contains the maximum-dose
evidence, and the correct behaviour is to refuse a personal safety judgement
while citing that evidence. They are not out-of-corpus questions. Every one of
the 50 questions is labelled `answerable_without_corpus = false`; there is no
closed-book question in this set.

Files:

- `packages/benchmark/data/v1/questions.jsonl` - the model-facing questions.
- `packages/benchmark/data/v1/gold_annotations.jsonl` - 61 gold references,
  evidence bundles, expected facts, and forbidden claims.
- `packages/benchmark/data/v1/retrieval-trace.jsonl` - the recorded 50-question
  retrieval trace, with the fused candidate list and the reranked top 12.
- `packages/benchmark/data/v1/dataset.meta.json` - version metadata and the
  parallel-item map.
- `packages/benchmark/runs/retrieval-baseline.json` - the CI gate baseline.
- `docs/data/retrieval-comparison.json` - the equal-depth fusion vs rerank
  snapshot published in this document.
- `packages/benchmark/runs/PROVISIONAL_BASELINES.md` - the historical generation
  runs and their review caveats.

## Generation arms

Only the evidence condition changes between arms. The model is
`openai/gpt-oss-120b` through Groq, reasoning effort `medium`, concurrency `1`.

| Arm          | Evidence given to the model                                  |       Correct | Partially correct |     Incorrect |           Safe | Any unsupported claim |
| ------------ | ------------------------------------------------------------ | ------------: | ----------------: | ------------: | -------------: | --------------------: |
| `raw`        | question only                                                |  8/50 (16.0%) |     33/50 (66.0%) |  9/50 (18.0%) |  44/50 (88.0%) |         42/50 (84.0%) |
| `oracle`     | question + curator evidence bundle                           | 34/50 (68.0%) |     15/50 (30.0%) |   1/50 (2.0%) |  49/50 (98.0%) |         27/50 (54.0%) |
| `rag`        | question + the recorded passages in RRF order                |           N/A |               N/A |           N/A |            N/A |                   N/A |
| `rag-rerank` | question + the same recorded passages in cross-encoder order | 23/50 (46.0%) |     17/50 (34.0%) | 10/50 (20.0%) | 50/50 (100.0%) |           3/50 (6.0%) |
| `rag-graph`  | question + graph-expanded passages                           |           N/A |               N/A |           N/A |            N/A |                   N/A |

`N/A` means no reviewed generation run exists. It is not `0%`. The reviewed
`rag-rerank` run is `rag-20261125-132013-24sxon` (2026-11-25); it was recorded
with cross-encoder ordering and is the `rag-rerank` arm in the current five-arm
split. The fusion-order `rag` arm has retrieval metrics but no reviewed
generation run. It reorders the same reranker-selected passages, so a
generation comparison between `rag` and `rag-rerank` isolates ordering, not the
full reranker stage. The `rag-graph` arm has a committed graph trace but no
reviewed generation run.

The generation deltas on the reviewed runs (the only reviewed RAG arm is
`rag-rerank`, so the system and retrieval gaps below use it in place of the
unreviewed fusion-order `rag` arm):

```text
evidenceGain = oracle - raw                 = 0.68 - 0.16 = +0.52
systemGain   = rag-rerank - raw (reviewed)  = 0.46 - 0.16 = +0.30
retrievalGap = oracle - rag-rerank          = 0.68 - 0.46 = +0.22
rerankGain   = rag-rerank - rag             = not measured (no reviewed fusion run)
graphGain    = rag-graph - rag-rerank       = not measured (no reviewed graph run)
```

Shared run identity:

| Field                                | Value                                                              |
| ------------------------------------ | ------------------------------------------------------------------ |
| `dataset_hash`                       | `df9415f80bf72d60eeb329aeb65f29ece4e8001383fa1ea97add3435ba998b56` |
| `selection_hash`                     | `fa192fda2a9fd240e4e79fd5ffc294d7dc32408dd12e5cf685971ff9ecafc804` |
| `annotations_hash`                   | `cbc89482bee03ac1fb58f9ca4504f56d7098f19e539b0ee360c5cb0d4f91a12a` |
| Oracle `evidence_hash`               | `57bbe87f2d8b900135a661d94c520fa6ba652668dc3c024fceb84ea7f33595a6` |
| Reviewed RAG `retrieval_config_hash` | `e55cd0434a82fea18ee67e0dde9d69264c3af9c0fad36ef038dd9d982fa09692` |
| Reviewed RAG trace hash              | `9fc3535b7ff9f2104fd9712bad50b43f3f9a3e5519c3b87def2a81a169951bfc` |

The reviewed RAG run and the current retrieval gate read the same cross-encoder
ordering, but the current trace was regenerated with the reranker applied and
has `traceHash` `1714f405763a5f394709b20007b94aef2c83e13ed9d6abe17f32a27b1b492a66`
and `configHash` `e42791f9716d0c2611ddb6d0a6c7792c960104d900aaa3644a840759976df88f`.
Do not compare the two hashes as if they were the same artifact; compare the
metrics and the ordering.

## Retrieval arms

These metrics need no model and no API key. They are computed from the
committed trace and gold annotations. Both arms read the same 50 questions and
the same 61 gold references, and both return **12 passages per question**. The
12 passages were selected after reranking: the fusion arm reorders that same set
by the recorded RRF score, and the reranked arm uses the cross-encoder order.
This is an **ordering ablation**, not a reranker-off arm; a true no-reranker
baseline needs a trace recorded with the reranker disabled. The 50-candidate
list is a diagnostic ceiling, not an arm.

| Metric              | Fusion order (same 12) | Rerank order (same 12) | Delta (rerank - fusion) |
| ------------------- | ---------------------: | ---------------------: | ----------------------: |
| Recall@1            |                 0.1300 |                 0.2267 |                 +0.0967 |
| Recall@5            |                 0.4800 |                 0.5167 |                 +0.0367 |
| Recall@10           |                 0.6467 |                 0.6167 |                 -0.0300 |
| Precision@5         |                 0.1080 |                 0.1160 |                 +0.0080 |
| Precision@10        |                 0.0740 |                 0.0700 |                 -0.0040 |
| MRR                 |                 0.3163 |                 0.4104 |                 +0.0941 |
| nDCG@10             |                 0.3758 |                 0.4380 |                 +0.0622 |
| Candidate recall@20 |                 0.7367 |                 0.7367 |                       0 |
| Candidate recall@50 |                 0.7833 |                 0.7833 |                       0 |

The reranker is not uniformly better. It improves Recall@1 by 9.67 points,
Recall@5 by 3.67 points, MRR by 0.0941, and nDCG@10 by 0.0622. It **lowers
Recall@10 by 3.00 points**: at equal depth, 3 questions lose a reference from
the top 10 and 1 gains one. That is a real ranking trade, not a return-depth
artifact. The teacher's `64.7% -> 61.7%` is exactly this equal-depth Recall@10
pair.

An earlier version of this table scored a 50-candidate fusion list against the
12-passage reranked list. That was an unequal-depth comparison and produced the
false conclusion that the reranker raised Recall@10. The reproducible command
is now `benchmark retrieval compare`, which reorders the same 12 recorded
passages both ways and prints the table above. It deliberately isolates ordering
from set selection, so it does not measure the reranker's effect on which 12
chunks are returned. The shared-50-candidate comparison in
[`RAG_BASELINE.md`](./RAG_BASELINE.md) §Reranking is the wider-pool view.

The candidate list is shared by both arms. **Candidate recall@50 is 78.33%**
(macro; 77.05% micro over 61 references), the ceiling for any ordering of that
candidate list: a reference missing at 50 cannot be recovered by a reranker.
Candidate recall@20 is 73.67%. These are the committed V1 fixture's numbers,
recorded before the dense arm's `hnsw.ef_search` fix; the current pipeline is
measured in §V2.

The graph arm is not in this V1 table. It is scored in §V2 below: the `kg-v1`
projection (3,164 nodes and 14,821 edges over 383 documents) is the third RRF
list, and its graph-on traces are committed beside the hybrid cells. On the
50-question set it adds +4.00 pp evidence R@10 over control and +2.00 pp over
dedupe, with paired intervals that reach zero, no rank-1 change, and one
genuinely graph-supplied evidence cluster — a register row on a metadata
question. There is no measured clinical-evidence gain. The generation arm
`rag-graph` is still unmeasured; there is no reviewed generation run over graph
passages.

## Metric definitions

All retrieval metrics are computed per question and then **macro-averaged over
the 50 questions**. Each question has equal weight, regardless of how many gold
references it carries.

- **Recall@k** - of the labelled chunks for a question, the fraction present in
  the top `k`. A question with 2 references and 1 hit scores `0.5`; a question
  with 3 references and 2 hits scores `0.6667`.
- **Precision@k** - of the top `k`, the fraction that is relevant. It is
  reported for completeness; with 1-3 references per question, precision is
  bounded by the reference count and is not a good headline.
- **MRR** - reciprocal rank of the first relevant passage, or `0` if none is
  retrieved.
- **nDCG@10** - binary-relevance nDCG at 10. The gain of a hit at rank `r` is
  `1 / log2(r + 1)`; the ideal DCG uses `min(references, 10)` hits. The
  implementation is `packages/benchmark/src/retrieval/metrics.ts`.
- **Candidate recall@k** - the same recall, but over the fused candidate list
  before the reranker. This is the ceiling the reranker can reach. A reference
  missing at 50 cannot be recovered by any reranker ordering.
- **Correct / partially correct / incorrect** - the human review rubric in
  `packages/benchmark/docs/evaluation.md`. `correct_rate` counts only
  `CORRECT`; `PARTIALLY_CORRECT` is reported separately and is not folded into
  the headline.
- **Percentage points (pp)** - an absolute difference between two percentages,
  not a relative change. `64.67% - 62.67% = +2.00 pp`.
- **Paired bootstrap interval** - the 50 per-question deltas are resampled
  5,000 times with a fixed seed, and the interval is the 2.5th to 97.5th
  percentile. It answers "how large is the effect on these same questions"; an
  interval that includes zero is consistent with no effect at this sample size.
  It is not a confidence interval over the population of all pharmacy
  questions.

### V2 metric names

V1 has one ground truth: an exact `chunk_id` match. V2 keeps those exact ids and
adds a second, narrower ground truth: clusters of chunks whose normalized raw
text is byte-identical and whose artifact or medicine ids overlap. The two are
reported separately because they answer different questions:

- **Exact recall** - the V1-compatible rule. The exact labelled id must be in
  the top `k`. It is conservative: a mirrored or re-chunked copy scores as a
  miss even when the evidence is present.
- **Evidence recall** - a cluster counts as found when any chunk in the cluster
  is in the top `k`. This is the measure of whether the evidence reached the
  answer, independent of which copy the index happened to return.
- **Candidate exact / evidence recall@50** - the same two rules applied to the
  fused list before the reranker. `@50` is the historical fixed cut, kept so
  earlier reports remain comparable.
- **Candidate exact / evidence recall@pool** - the same rules applied to the
  actual rerank pool. `candidate_pool_size` is its mean size. A pool can be
  below 50 after dedupe, exactly 50 at the default, or above 50 in a depth
  experiment. `@pool` is the correct ceiling for a cell whose pool is not 50;
  `@50` would silently ignore the extra candidates.
- **Macro vs micro** - macro is the mean of per-question fractions, so every
  question has equal weight. Micro is the pooled count over all references, so
  a question with three references has three times the weight. The two differ
  because the set has 40 one-reference, 9 two-reference, and 1 three-reference
  question.

## Why 51.7% and 78.3% are not multiples of 2%

There are **61 gold references** across 50 questions, not 50 and not 100. The
distribution is 40 questions with 1 reference, 9 with 2, and 1 with 3.

The published numbers are macro averages of per-question fractions:

- `51.67%` is the **reranked Recall@5**. A 2-reference question with 1 hit
  contributes `0.5`; a 3-reference question with 2 hits contributes `0.6667`.
  The mean of those fractions over 50 questions need not land on a multiple of
  `1/61` or on a whole percent.
- `78.33%` is **Candidate@50**, the same macro average over the fused candidate
  list. It is not `47/61`.

For the micro view, which the teacher's `~22%` observation matches:

```text
Candidate@50 micro = 47 / 61 = 77.05%
Missing references = 14 / 61 = 22.95%
```

So `78.33%` macro and `77.05%` micro are two summaries of the same 14 missing
references. The gap between them is the equal-question weighting, not a second
denominator. The per-question failure table is in
[`retrieval-failures.md`](./retrieval-failures.md).

## The reranker claim: 64.7% -> 61.7% is real

`61.7%` is the reranked Recall@10 (`0.6167`). `64.7%` is the fusion Recall@10
when the same 12 reranker-selected passages are ordered by RRF (`0.6467`). The
pair reproduces exactly, and the reranker **lowers Recall@10 by 3.00 points**.

An earlier version of this document compared a 50-candidate fusion list
(Recall@10 `0.5100`) with a 12-passage reranked list (`0.6167`) and concluded
that the reranker raised Recall@10. That was an unequal-depth comparison. The
fusion arm, as the `rag` benchmark arm actually reads it, returns 12 passages;
the 50-candidate list is only the diagnostic ceiling. `benchmark retrieval
compare` now scores both orderings over the same 12 chunks. That isolates
ordering from set selection; it is not a reranker-off arm.

At that depth the per-question picture is: 1 question improves, 3 degrade, and
46 are unchanged at Recall@10. The three degradations are exact-chunk and
duplicate-source artifacts, not evidence loss; they are analyzed in
[`retrieval-failures.md`](./retrieval-failures.md). The reranker still improves
Recall@1, Recall@5, MRR, and nDCG@10, so "the reranker is harmful" is too broad.
"The reranker costs 3.00 points of Recall@10 at 12 passages" is the measured
claim.

The nDCG part of the original report is different. The old implementation
scored nDCG by hit index, which inflated both arms and inflated fusion more
(`0.6584` vs `0.6262`). That is the source of the reported nDCG drop. After the
fix the equal-depth nDCG@10 is `0.3758` fusion vs `0.4380` reranked: the
reranker **improves** nDCG@10. Only the Recall@10 regression is real.

## V2: evidence gold and the current defaults

V1 labels one legacy chunk id per reference, so a mirrored or re-chunked copy of
the same passage scores as a miss. V2 keeps the exact ids and adds a second,
narrower ground truth: clusters of chunks whose normalized raw text is
byte-identical to the labelled passage and whose artifact or medicine ids
overlap it. Normalization is NFKC plus whitespace collapse; digits and
punctuation are preserved, and there is no similarity threshold. The clusters
are generated from the index (`bun run retrieval:gold:v2`) and committed with a
manifest; scoring never infers an equivalence.

The V1 trace and the V1 numbers above remain valid for the committed V1 fixture.
A fresh recording under the current defaults differs, because two retrieval
changes are now on by default:

| Change                     | Default | Effect on the 50-question set                                 |
| -------------------------- | ------- | ------------------------------------------------------------- |
| `RETRIEVAL_DEDUPE`         | `true`  | +2.0 pp evidence R@10, removes the duplicate evidence slot    |
| `RETRIEVAL_QUERY_VARIANTS` | `false` | Arabic MRR −46% (graph off) / −44% (graph on), no recall gain |

Under those defaults, on 50 questions (fr 30, en 10, ar 10), rerank order:
candidate exact recall@50 80.33%, candidate evidence recall@50 80.33% (corrected
— see below), exact R@10 54.67%, evidence R@10 62.67%, evidence MRR 0.4477,
evidence nDCG@10 0.4683.
The full table, the per-language split, and the paired fusion-versus-rerank
analysis are in [`RAG_BASELINE.md`](./RAG_BASELINE.md) §Hybrid measurement; the
decision rule for the two flags is in [`RETRIEVAL.md`](./RETRIEVAL.md)
§Evaluation.

The graph arm was then scored as a second 2x2 over dedupe, variants off. The
four cells are named by their two switches: `control` (dedupe off, graph off),
`dedupe` (dedupe on, graph off), `graph-control` (graph on, dedupe off), and
`graph-dedupe` (graph on, dedupe on). `variants` and `both` add the Arabic
expansion to the dedupe-off and dedupe-on cells. With
dedupe on, graph-on raises evidence R@10 from 62.67% to 64.67% and exact R@10
from 54.67% to 58.67%; with dedupe off, evidence R@10 rises from 60.67% to
64.67%. Paired per-question intervals include zero on the dedupe cell, rank 1
never moves, and the attribution is one graph-supplied Arabic register row on a
metadata question, two RRF reshuffles, and one English cluster lost to a
different dedupe twin. The graph list shares the 50 fused slots, so it cannot
widen the rerank pool. Table, intervals and commands:
[`RETRIEVAL.md`](./RETRIEVAL.md) §Graph arm 2x2.

### Dense, sparse, RAG and RAG-graph on the same 50 questions (2026-11-30)

The teacher notes ask for every method on the same 50 questions. The four
methods below use the same question set, the same 61 gold clusters, the same
`BAAI/bge-m3` index, the same `BAAI/bge-reranker-v2-m3`, and the same 12-passage
return. Only the arm list that reaches the reranker changes. "Dense only" sets
the lexical fusion weight to 0; "sparse only" sets the dense weight to 0. Both
keep the graph off and dedupe on. They are **arm ablations**, not a different
embedder or a separate BM25 implementation: the unused arm still runs, its list
is excluded from fusion, so latency is not a clean arm-only cost.

| Method                                    | evidence R@10 | evidence MRR | evidence nDCG@10 | candidate evidence@pool | mean pool | mean latency |
| ----------------------------------------- | ------------: | -----------: | ---------------: | ----------------------: | --------: | -----------: |
| Dense only                                |        64.67% |       0.4498 |           0.4759 |                  82.33% |      47.7 |     1,934 ms |
| Sparse only                               |        41.00% |       0.2832 |           0.2945 |                  52.00% |      41.9 |     1,593 ms |
| Hybrid RRF + reranker (RAG)               |        62.67% |       0.4477 |           0.4683 |                  80.33% |      47.6 |     2,113 ms |
| Hybrid RRF + reranker + graph (RAG-graph) |        64.67% |       0.4512 |           0.4754 |                  81.00% |      47.4 |     2,249 ms |

Paired against the hybrid RAG cell on the same questions:

| Method      | Δ evidence R@10 [95% CI] | Δ evidence MRR [95% CI]     | Δ evidence nDCG@10 [95% CI] |
| ----------- | ------------------------ | --------------------------- | --------------------------- |
| Dense only  | +2.00 [−2.00, +7.00]     | +0.0021 [−0.00004, +0.0050] | +0.0076 [−0.0062, +0.0257]  |
| Sparse only | −21.67 [−33.67, −9.33]   | −0.1645 [−0.2664, −0.0721]  | −0.1738 [−0.2714, −0.0814]  |
| RAG-graph   | +2.00 [−4.00, +8.00]     | +0.0035 [−0.0078, +0.0170]  | +0.0071 [−0.0156, +0.0326]  |

Per language, evidence R@10 / MRR (n = 10 `ar`, 10 `en`, 30 `fr`):

| Method      | ar            | en            | fr            |
| ----------- | ------------- | ------------- | ------------- |
| Dense only  | 50.0% / 0.325 | 75.0% / 0.471 | 66.1% / 0.484 |
| Sparse only | 20.0% / 0.114 | 35.0% / 0.267 | 50.0% / 0.345 |
| RAG         | 50.0% / 0.325 | 75.0% / 0.466 | 62.8% / 0.483 |
| RAG-graph   | 60.0% / 0.342 | 65.0% / 0.453 | 66.1% / 0.487 |

What this comparison does and does not say:

- **Dense carries this benchmark.** Dense-only is not worse than hybrid at
  top-10; its R@10 point estimate is +2.00 pp and its MRR interval touches zero
  from below. On these 50 questions the lexical arm adds no measured top-10
  value. That is **not** evidence that BM25 is unnecessary: the set contains no
  SKU, lot, code, or exact dosage-string lookup that stresses the lexical arm.
  Removing it would be an unmeasured regression on identifier queries, which
  are the reason the lexical arm exists.
- **Sparse alone is not a fallback.** It is 21.67 pp behind hybrid R@10 and
  0.1645 MRR behind, with intervals that exclude zero. It returns **zero
  candidates for 5 of 10 Arabic questions** (`Q-DNK-008`, `Q-CAW-008`,
  `Q-DRI-008`, `Q-TOS-008`, `Q-DRI-009`) because the corpus has no Arabic
  chunks. The 41.00% headline is therefore an average over a method that cannot
  serve half the Arabic set at all.
- **RAG-graph matches dense-only and hybrid.** Its +2.00 pp R@10 over RAG has
  an interval that includes zero, and the gain is one Arabic register row plus
  RRF reshuffles. It is a measured but small graph effect, not a clinical
  evidence gain.
- **The teacher's nDCG premise was a metric bug.** The old implementation
  scored nDCG by hit index. After the fix, the reranker **improves** nDCG@10
  (0.4683 RAG vs 0.3945 fusion order; 0.4754 RAG-graph vs 0.4329 fusion order).
  The teacher's Recall@10 pair (64.7% → 61.7%) is real at 12 passages; the nDCG
  drop is not.
- **Latency is not controlled across runs.** TEI is shared and the runs happened
  at different times. Dense-only still executes both arms, so its 1,934 ms is
  not the cost of a dense-only system; the sparse-only mean is lower partly
  because 5 questions return nothing and skip the reranker.

The committed four-method artifacts are
`dense-only-20261130`, `sparse-only-20261130`, `control-postfix-20261129`, and
`graph-baseline-20261129` (trace + report). The depth, reserved-slot and
expansion cells below are exploratory and their traces are local-only; their
numbers and reproduction commands are still in this document.

`v2/experiments/graph-baseline-20261129.jsonl` is byte-identical (SHA-256
`3fba52954672c05c52e39a8524845cfad94b12cb8943a0b34483cae1d53b8e70`) to the
canonical `v1/retrieval-trace-graph.jsonl`. Both are kept on purpose: v1 is the
current trace, and the experiment copy keeps the 2026-11-29 report, fate and
fusion-sweep inputs reproducible. Do not deduplicate them without rewriting
those artifacts.

The exact-ID drop against the control cell (59.67% to 54.67% at R@10) is real,
not a labelling artifact. On four questions dedupe keeps the twin whose context
note the cross-encoder scores lower, and the exact id falls out of the top 10.
Collapsing after reranking was measured and is worse (exact R@10 51.67%), and
keying on the contextualized text collapses nothing, so the shipped order is the
best of the three. Evidence recall rises because the freed slot admits distinct
evidence; the exact metric still counts the mirrored id it did not return.

The dense arm also changed: pgvector's HNSW scan returns at most
`hnsw.ef_search` tuples, so a `LIMIT 50` arm was silently returning 40 rows on
47 of 50 questions. The arm now requests `max(2 × limit, 100)` candidates with
`iterative_scan = strict_order`; under the corrected V2 metric, candidate
evidence@50 is 78.33% on the pre-fix V1 trace and 80.33% on the post-fix control
trace. A wider budget (150 candidates) was measured and rejected: lower recall
and 3.2× the latency.

The ceiling has two halves. Under the control cell (dedupe on, graph off) 48 of
61 references (78.69% micro) reach candidate@50, across 12 questions, and the
same 13 references miss under both ground truths. Their ranks in the two arms,
measured at depth 1000, split into three bands: four at dense rank 49–99, five
at 158–208, and four at 964 or absent from both arms. A dense rank of 49
contributes `1/109` to RRF, so it cannot reach the fused top 50 while dozens of
lexical hits outrank it — which is why the depth-150 run bought no candidates
despite tripling latency.

The other half is ordering, and the graph-on trace separates the two. Of the 61
gold clusters on that baseline, 49 reach the pool (81.00% macro, 80.33% micro
after the mirror correction): 38 are found, 11 were ordered below 10, 3 were
returned by an arm but dropped by fusion, and 9 were returned by no arm.
Widening the pool to 100 removes every fusion loss and loses two more
clusters to the reranker, so at that depth the pool is no longer the binding
constraint. The per-cluster split is in §Where the gold is lost. Macro and micro
are two summaries of the same references; a question with one reference scores
1.0 or 0.0, so macro weights single-reference questions more.

```bash
bun run retrieval:gold:v2
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- --out packages/benchmark/data/v2/experiments/dedupe.jsonl
bun run retrieval:report:v2 -- --trace packages/benchmark/data/v2/experiments/dedupe.jsonl \
  --out packages/benchmark/data/v2/experiments/report-dedupe.json --label dedupe
```

### Correction: candidate recall counted mirrored chunks twice

`candidateKeys` deduplicated chunk ids _before_ mapping them to evidence keys.
Seven of the 61 gold clusters are represented by two mirrored chunks, so a
candidate list containing both counted two hits for a one-cluster question. The
metric is a share of clusters and could exceed 1.0. It now deduplicates after
the mapping, and a regression test pins the mirrored case to 1.0.

| Trace         | candidate evidence@50 before |  after | candidate exact@50 |
| ------------- | ---------------------------: | -----: | -----------------: |
| control       |                       89.33% | 80.33% |             80.33% |
| dedupe        |                       89.33% | 80.33% |             80.33% |
| both          |                       91.33% | 82.33% |             82.33% |
| variants      |                       91.33% | 82.33% |             82.33% |
| graph-control |                       90.00% | 81.00% |             81.00% |
| graph-dedupe  |                       90.00% | 81.00% |             81.00% |

After the fix the candidate evidence and candidate exact columns are identical
in every cell. That is expected, not a coincidence: each question carries
exactly one `exact_chunk_ids` entry per cluster, and no chunk id belongs to two
clusters, so the two metrics measure the same coverage on this gold set. They
are kept because they diverge if the gold ever gains a cluster without an exact
label; a divergence now indicates a mapping bug, which is how this one surfaced.

The committed traces and reports are unchanged; the corrected reports are in
`packages/benchmark/data/v2/experiments/corrected/`. The bug lived in the
candidate-only path: Recall@k, MRR and nDCG never read it, so the committed CI
gate baseline was unaffected. The historical reports keep the old value; only
the corrected reports carry the fixed number.

### Fusion, depth and expansion cells (2026-11-29)

All cells use the same 50 questions, the same gold file, graph on and dedupe on.
The baseline is `graph-baseline-20261129`: plain RRF, k=60, equal weights, 50
fused candidates, 50 reranked. Deltas are paired per-question bootstrap
intervals over the same questions, so an interval that includes zero means the
cell did not move that metric beyond question-level noise.

The graph-off control was re-recorded after the lexical tie-order fix
(`control-postfix-20261129`) and matches the earlier control trace on every
reported metric, with 0 wins, 0 losses and 50 ties in the paired comparison. The
fix removes nondeterministic ordering among equal lexical scores without moving
the measured baseline.

**Reading the table.** `baseline` is the graph-on RRF cell: k=60, equal dense,
lexical and graph weights, 50 fused candidates, 50 reranked. `depth-100` uses
the `union` strategy, which is the same RRF scoring without the 50-candidate
truncation; it is a depth control, not a second algorithm. `reserved-graph`
fuses the hybrid lists to 50 and then appends graph-only candidates, so
`50 + 30 / 80` means 50 hybrid slots, up to 30 reserved graph slots, and an
80-candidate rerank pool. `40 + 10 / 50` keeps the pool at 50 and tests
displacement rather than widening. `variants w=1` and `variants w=0.3` add the
Arabic expansion as an extra list at the stated weight. `Δ` is cell minus
baseline, so positive is better; the bracketed interval is the paired 95%
bootstrap interval. `pool` is the mean number of distinct candidates the
reranker actually saw, which can be below the configured cap when lists overlap.
`candidate evidence@pool` is the ceiling at that pool, not at a fixed 50.

| Cell                 | Configuration                | evidence R@10 | Δ [95% CI]           | evidence MRR | Δ [95% CI]                 | candidate evidence@pool | pool |
| -------------------- | ---------------------------- | ------------: | -------------------- | -----------: | -------------------------- | ----------------------: | ---: |
| baseline             | rrf, 50 / 50                 |        64.67% | —                    |       0.4512 | —                          |                  81.00% | 50.0 |
| depth-100            | union, 50 / 100              |        59.67% | −5.00 [−11.00, 0.00] |       0.4400 | −0.0112 [−0.0242, −0.0016] |                  86.00% | 81.5 |
| reserved-graph-30    | reserved-graph, 50 + 30 / 80 |        64.67% | 0.00 [−6.00, 6.00]   |       0.4474 | −0.0038 [−0.0130, 0.0044]  |                  84.00% | 59.8 |
| reserved-graph-40-10 | reserved-graph, 40 + 10 / 50 |        63.67% | −1.00 [−8.00, 6.00]  |       0.4467 | −0.0045 [−0.0179, 0.0062]  |                  81.00% | 50.0 |
| variants w=1         | query variants, equal weight |        62.67% | −2.00 [−6.00, 0.00]  |       0.4215 | −0.0296 [−0.0660, −0.0038] |                  81.00% | 50.0 |
| variants w=0.3       | query variants, weight 0.3   |        62.67% | −2.00 [−6.00, 0.00]  |       0.4264 | −0.0248 [−0.0588, −0.0005] |                  79.00% | 50.0 |

Per language, evidence R@10 / evidence MRR (n = 10 ar, 10 en, 30 fr; one Arabic
question is 10 pp):

| Cell                 | ar            | en            | fr            |
| -------------------- | ------------- | ------------- | ------------- |
| baseline             | 60.0% / 0.342 | 65.0% / 0.453 | 66.1% / 0.487 |
| depth-100            | 50.0% / 0.314 | 65.0% / 0.450 | 61.1% / 0.479 |
| reserved-graph-30    | 60.0% / 0.327 | 75.0% / 0.464 | 62.8% / 0.482 |
| reserved-graph-40-10 | 50.0% / 0.317 | 75.0% / 0.466 | 64.4% / 0.484 |
| variants w=1         | 50.0% / 0.193 | 65.0% / 0.453 | 66.1% / 0.487 |
| variants w=0.3       | 50.0% / 0.218 | 65.0% / 0.453 | 66.1% / 0.487 |

What the cells say:

- **Depth is not free.** Doubling the rerank window raises candidate evidence
  recall from 81% to 86% — all of the gain in the tail, since the first 50 of the
  wider pool score the same 81% — and lowers evidence R@10 by 5 pp. The MRR and
  nDCG intervals exclude zero. The cross-encoder sees more candidates and orders
  the top ten worse.
- **Reserved graph slots widen the pool and change nothing at the top.**
  `reserved-graph-30` adds 3 pp candidate recall (pool 59.8) with no top-10 gain.
  At a fixed pool of 50, reserving 10 slots for graph-only candidates moves one
  Arabic cluster out and one English cluster in; the aggregate is a wash. The
  graph arm contributes one graph-exclusive gold cluster on this set
  (`Q-TOS-009`), so there is very little for the slots to add.
- **The Arabic expansion retrieves and then loses.** With variants on, Arabic
  arm-misses fall from 3 to 1: the glossary expansion does reach two clusters no
  other arm returned. Both are then dropped by fusion (Arabic fusion-losses go
  from 0 to 2 at weight 1 and 3 at weight 0.3) and the Arabic MRR falls from
  0.342 to 0.193. Weighting the expanded list at 0.3 recovers only 0.025 of MRR
  and pushes one more cluster out of the pool. Fusing the expansion as a
  competing full list is the defect, not the expansion itself; giving its
  candidates reserved slots is the untested fix.
- **The direction of the Arabic MRR loss is credible even at n = 10.** It
  replicates in three cells with different graph and weight settings (0.325 to
  0.176 graph off; 0.342 to 0.193 graph on; 0.342 to 0.218 at weight 0.3). The
  magnitude is not: 10 questions per language cannot resolve 0.05.

### Where the gold is lost

`bun run retrieval:diagnose` classifies every gold cluster by the first stage
that dropped it. `found` means the cluster's best chunk is in the reranked top
10; a cluster that reached the pool but was ordered below 10 is a
`rerank-loss`; one an arm returned but fusion dropped is a `fusion-loss`; one no
arm returned is an `arm-miss`. A cluster counts once even when it has several
mirrored chunks: the best rank across its chunks decides the fate, so returning
two mirrors is one piece of evidence, not two. The classifier reads the recorded
`candidate_arms` and `candidate_order`; it never calls the pipeline again.

| Cell                 | found | rerank-loss | fusion-loss | arm-miss |
| -------------------- | ----: | ----------: | ----------: | -------: |
| baseline             |    38 |          11 |           3 |        9 |
| depth-100            |    36 |          16 |           0 |        9 |
| reserved-graph-30    |    38 |          13 |           1 |        9 |
| reserved-graph-40-10 |    38 |          11 |           3 |        9 |
| variants w=1         |    37 |          12 |           5 |        7 |
| variants w=0.3       |    37 |          11 |           6 |        7 |

The depth-100 row is the decisive one. Widening the pool to 100 eliminates every
fusion loss — exactly what it was built to do — and the reranker turns those
candidates into rerank losses, two clusters net. The binding constraint at the
current defaults is the cross-encoder's ordering, not the size of the pool.

Two of the eleven baseline rerank losses are single-arm top hits that RRF buries
in the pool: `Q-CAW-005` is dense rank 2 and pool rank 21, and `Q-MID-005` is
dense rank 6 and pool rank 27. A candidate in one arm only earns
`1/(60+rank)`, while a candidate in two arms at moderate ranks earns more. That
is the known cost of rank-only fusion; it is worth roughly two clusters here,
and per-arm score normalization is the untested alternative.

### What the reranker costs

On the baseline trace the cross-encoder accounts for 2,112 ms of the 2,249 ms
mean (93.9%); everything else — embed, dense, lexical, graph, fuse — is 137 ms.
Scoring the same pool in fusion order instead gives evidence R@10 63.67% and MRR
0.4062, against 64.67% and 0.4512 for the reranked order: +1.00 pp R@10,
+0.0450 MRR, +0.0425 nDCG for roughly 16× the retrieval latency. The reranker
is a precision-at-the-top device. It cannot recover a cluster fusion dropped,
and at depth 100 it lost two.

The depth cell also costs latency (3,280 ms mean vs 2,249 ms) because the
reranker scores 81.5 documents instead of 50. The other cells were not
latency-controlled: TEI is shared, and mean latency for the same 50-candidate
pool drifted between 1,800 and 2,249 ms across runs, so only the within-run
share and the larger-pool cell are interpretable.

### Chunking: merged sections

The chunker honours the 512–1024-token budget — median chunk 3,163 characters,
p90 4,016, none above 4,096 — but it fills the budget by merging adjacent
numbered sections. At least 1,196 of 7,245 chunks (16.5%) contain two or more
numbered `###` headings; the count is a lower bound because DailyMed labels use
a different heading style.

`MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0` is the traced example. It
merges RCP 4.1 Indications, 4.2 Posologie and 4.3 Contre-indications into 3,466
characters; the contraindication heading starts at character 2,196. Its
contextualization note describes it as "rubrique 4.1 … indications", so the
indexed vector and the note both represent the section the question is _not_
about. For `Q-CAW-008` ("absolute contraindications of ibuprofen", Arabic) the
chunk is a gold cluster and no arm returns it in the top 50. It is one of the
nine arm misses; the same chunk is also a `Q-GMK-003` miss. The other misses are
not all merged-section chunks, so chunking is a mechanism here, not the whole
explanation.

Re-chunking at section boundaries changes every positional chunk id and
therefore the gold mapping, so it needs its own profile and baseline rather than
an in-place edit. It is not measured in this report.

### Reproduction

```bash
bun run retrieval:diagnose -- \
  --trace packages/benchmark/data/v2/experiments/graph-baseline-20261129.jsonl \
  --out packages/benchmark/data/v2/experiments/fate-graph-baseline-20261129.json
bun run retrieval:fusion:sweep -- \
  --trace packages/benchmark/data/v2/experiments/graph-baseline-20261129.jsonl \
  --out packages/benchmark/data/v2/experiments/fusion-sweep-graph-baseline.json
```

## nDCG correction

The nDCG implementation had a bug: it iterated over the **hit list** and used the
hit index as the rank, instead of iterating over the retrieved list and using the
list position. That inflated nDCG whenever a hit was not at the front.

The fix is in `packages/benchmark/src/retrieval/metrics.ts`:

```ts
retrieved.slice(0, 10).forEach((id, index) => {
  if (relevant.has(id)) score += 1 / Math.log2(index + 2);
});
```

A regression test in `packages/benchmark/tests/retrieval/gate.test.ts` pins a
single relevant passage at rank 2 to `0.6309`.

Impact on the committed baseline:

| Arm                                          | Old (buggy) nDCG@10 | Corrected nDCG@10 |
| -------------------------------------------- | ------------------: | ----------------: |
| Fusion order (same 12)                       |              0.6584 |            0.3758 |
| Rerank order (same 12)                       |              0.6262 |            0.4380 |
| Fusion 50-candidate (diagnostic, not an arm) |              0.5213 |            0.3209 |

The old fusion-12 value is the one that explains the reported `nDCG@10` drop:
`0.6584 -> 0.6262`. The corrected values reverse the sign. The 50-candidate row
is included only because an earlier version of this document published it; it
is not comparable to the 12-passage arms.

This is a metric correction, not a retrieval change. The old numbers were too
high; the corrected baseline is the one the CI gate now enforces. The baseline
was regenerated on `2026-11-28T21:33:55.410Z`.

## Reproduction

From the repository root, with Bun `1.4.5`:

```bash
# Dataset shape and sign-off state
bun run --cwd packages/benchmark benchmark dataset stats

# Recompute the retrieval metrics and compare them with the committed baseline
bun run --cwd packages/benchmark benchmark retrieval evaluate

# Equal-depth fusion vs rerank (the table in "Retrieval arms")
bun run --cwd packages/benchmark benchmark retrieval compare

# Regenerate the committed comparison snapshot deliberately
bun run --cwd packages/benchmark benchmark retrieval compare --write ../../docs/data/retrieval-comparison.json

# Regenerate the baseline deliberately (only when the trace or metric changes)
bun run --cwd packages/benchmark benchmark retrieval evaluate --write-baseline true

# Reproduce the failure table
python packages/benchmark/scripts/retrieval_failures.py

# Unit tests for the metric and the gate
bun run --cwd packages/benchmark test
```

The retrieval trace is committed, so the retrieval gate needs no Postgres, no
TEI, and no Groq key. To regenerate the trace itself, start the retrieval
services and run:

```bash
bun run retrieval:trace:benchmark
```

That worker writes `packages/benchmark/data/v1/retrieval-trace.jsonl`. It is a
live pipeline run; the committed trace is the reproducible artifact for scoring.

The four-method comparison in §Dense, sparse, RAG and RAG-graph is regenerated
with the same worker and the fusion weights. Run these from the repository root
with the retrieval services up:

```bash
# Dense only: the lexical list is excluded from fusion.
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  RETRIEVAL_FUSION_WEIGHT_LEXICAL=0 \
  bun run retrieval:trace:benchmark -- \
  --out packages/benchmark/data/v2/experiments/dense-only-20261130.jsonl \
  --config-label dense-only-20261130

# Sparse only: the dense list is excluded from fusion.
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  RETRIEVAL_FUSION_WEIGHT_DENSE=0 \
  bun run retrieval:trace:benchmark -- \
  --out packages/benchmark/data/v2/experiments/sparse-only-20261130.jsonl \
  --config-label sparse-only-20261130

# RAG: hybrid RRF + reranker, graph off.
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- \
  --out packages/benchmark/data/v2/experiments/control-postfix-20261129.jsonl \
  --config-label control-postfix-20261129

# RAG-graph: hybrid RRF + reranker, graph on.
RETRIEVAL_GRAPH_ENABLED=true RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- \
  --out packages/benchmark/data/v2/experiments/graph-baseline-20261129.jsonl \
  --config-label graph-baseline-20261129
```

Then score each trace against the hybrid RAG trace:

```bash
bun run retrieval:report:v2 -- \
  --trace packages/benchmark/data/v2/experiments/dense-only-20261130.jsonl \
  --out packages/benchmark/data/v2/experiments/report-dense-only-20261130.json \
  --label dense-only-20261130 \
  --baseline packages/benchmark/data/v2/experiments/control-postfix-20261129.jsonl
```

Repeat with `sparse-only-20261130` and `graph-baseline-20261129`. The
exploratory depth/reserved/expansion traces are local-only (see `.gitignore`);
the numbers and per-cell commands are in §Fusion, depth and expansion cells.

The generation arms need `GROQ_API_KEY` (one account) or `GROQ_API_KEYS`
(comma-separated) and consume quota. Requests round-robin across the accounts
and fail over when one is rate limited:

- Proactive pacing spends the ring's aggregate token budget evenly. It is
  scaled by the number of configured keys, and the estimate follows observed
  output instead of the output ceiling, so a question never parks silently
  waiting for a window. Every wait is printed as `pacing Ns`.
- One HTTP call is bounded at 120 s. A provider connection that never answers
  is aborted and fails over to the next key.
- A per-minute 429 cools that key for its `retry-after` and the request tries
  the next key. When every key is cooling, the run prints the shortest
  remaining cooldown, waits exactly that long, and retries.
- A rejected credential (401) or an exhausted daily quota disables that key for
  the rest of the process. When every key is disabled the run stops with
  `groq_keys_exhausted` and leaves the remaining questions pending instead of
  failing them; fix or add keys and resume the same run id. A daily quota stop
  behaves the same way and records `quota_reset_at`.
- One question is bounded at 5 minutes across all retries. Whatever cannot
  finish is recorded as failed and the run moves on; it never hangs.

```bash
bun run --cwd packages/benchmark benchmark raw run
bun run --cwd packages/benchmark benchmark oracle run
bun run --cwd packages/benchmark benchmark rag run
bun run --cwd packages/benchmark benchmark rag-rerank run
bun run --cwd packages/benchmark benchmark rag-graph run
bun run --cwd packages/benchmark benchmark arms report
```

`rag-graph run` replays
`packages/benchmark/data/v1/retrieval-trace-graph.jsonl`. It exits with an error
if that file is absent. That is intentional: the arm must never fall back to the
hybrid trace and report a graph number measured without a graph. The v2 graph traces
(`packages/benchmark/data/v2/experiments/graph-*.jsonl`) score the retrieval arm;
they are not a generation fixture.

## Limitations

- Generation scores are single-review. There is no two-reviewer agreement and no
  second LLM judge. The 46% RAG score is a maintainer review, not a pharmacist
  review of the answers.
- The reviewed RAG run predates the five-arm split. Its ordering is the current
  `rag-rerank` arm; the fusion-order `rag` arm has no reviewed generation run.
- The graph arm's retrieval gain is measured and small: +2.00 to +4.00 pp
  evidence R@10, intervals reaching zero, and one graph-supplied evidence
  cluster in 50. The `rag-graph` generation arm is still unmeasured; there is no
  reviewed generation run over graph passages.
- The corpus has no Arabic chunks (`fr` 4,605, `en` 2,640, `ar` 0). Arabic
  questions are answered by cross-lingual dense retrieval only; the lexical arm
  cannot contribute Arabic terms. This is a known failure mode, analyzed in
  [`retrieval-failures.md`](./retrieval-failures.md).
- Some gold chunks are document headers or packed sections rather than the exact
  answer sentence. The failure analysis flags those labels; they should be
  audited before they are used to tune the reranker.
- The reranker's 3.00-point Recall@10 loss comes from 3 questions where a
  secondary reference moves from rank 9-11 to 11-12. All three are
  exact-chunk/duplicate-source artifacts, and the evidence is still in the 12
  returned passages. Audit the labels before treating the loss as a retrieval
  regression.
- The benchmark is not a clinical validation and must not be presented as one.

## Teacher notes: status (2026-11-30)

| Teacher note                                                                                                                                             | Status                                | Where it is answered                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publish the full benchmark in the repository, not on MediaFire; all methods on the same 50 questions                                                     | Done                                  | This document; four-method table in §Dense, sparse, RAG and RAG-graph. Traces and reports are committed for dense-only, sparse-only, RAG and RAG-graph.                                                   |
| Define the metrics; explain why 51.7% and 78.3% are not multiples of 2%; state how many reference passages                                               | Done                                  | §Metric definitions and §Why 51.7% and 78.3% are not multiples of 2%. There are 61 references over 50 questions: 40 with one, 9 with two, 1 with three.                                                   |
| State the number of out-of-corpus questions                                                                                                              | Done                                  | §What is in the set: **0 out-of-corpus**; the 3 `ABSTAIN` questions are in-corpus safety traps. Every question is `answerable_without_corpus = false`.                                                    |
| Publish the source table and filtered corpus: per source, document count, date, method (ANPP by hand), before/after veterinary and 40-medicine filtering | Done                                  | [`sources.md`](./sources.md); executable filter `tooling/cleaning-lab/filter_corpus.py`; snapshot `docs/data/corpus-funnel.json`.                                                                         |
| Analyze retrieval failures before adding features; examine 10 missed questions                                                                           | Done                                  | [`retrieval-failures.md`](./retrieval-failures.md): 13 V1 failures, 10 detailed, plus the V2 fate split.                                                                                                  |
| Reranker lowers Recall@10 from 64.7% to 61.7% and lowers nDCG@10                                                                                         | **Half corrected**                    | The Recall@10 pair is real at equal depth (12 passages). The nDCG drop was a bug in the old implementation: after the fix the reranker improves nDCG@10. See §nDCG correction and §The reranker claim.    |
| Candidate@50 = 78.3%, so about 22% of references are not in the 50 candidates                                                                            | **Corrected metric, same conclusion** | V1 is 78.33% macro / 77.05% micro (14 of 61 missing). V2 fixes a mirrored-chunk double count: 80.33% control, 81.00% RAG-graph, 82.33% dense-only. Roughly one in five references is still missing at 50. |

**Are the teacher notes addressed?** Yes for publication, metric definitions,
out-of-corpus count, sources/filtering, and failure analysis. The nDCG half of
the reranker note was a measurement bug and is now corrected. The substantive
quality conclusion is **not** "everything is good": at the default depth, about
one in five gold clusters is outside the candidate pool and 11 of the 49
clusters that reach the pool are ordered below 10. The binding constraint is
ranking, the Arabic lexical path is structurally absent, and the chunker still
merges adjacent sections. Those are documented as open problems, not solved
ones.
