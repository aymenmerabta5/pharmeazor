# Benchmark v1 - 50 questions, five arms, retrieval and generation

This is the published record of the 50-question PHARMEAZOR benchmark. It
supersedes the 20-question quick baseline in [`RAG_BASELINE.md`](./RAG_BASELINE.md)
for any claim about retrieval quality. The question set, gold annotations, and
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

| Arm                  | Evidence given to the model                         |       Correct | Partially correct |     Incorrect |           Safe | Any unsupported claim |
| -------------------- | --------------------------------------------------- | ------------: | ----------------: | ------------: | -------------: | --------------------: |
| `raw`                | question only                                       |  8/50 (16.0%) |     33/50 (66.0%) |  9/50 (18.0%) |  44/50 (88.0%) |         42/50 (84.0%) |
| `oracle`             | question + curator evidence bundle                  | 34/50 (68.0%) |     15/50 (30.0%) |   1/50 (2.0%) |  49/50 (98.0%) |         27/50 (54.0%) |
| `rag` (reviewed run) | question + recorded passages in cross-encoder order | 23/50 (46.0%) |     17/50 (34.0%) | 10/50 (20.0%) | 50/50 (100.0%) |           3/50 (6.0%) |
| `rag` (fusion order) | question + recorded passages in RRF order           |           N/A |               N/A |           N/A |            N/A |                   N/A |
| `rag-graph`          | question + graph-expanded passages                  |           N/A |               N/A |           N/A |            N/A |                   N/A |

`N/A` means no reviewed generation run exists. It is not `0%`. The reviewed
`rag` run is `rag-20261125-132013-24sxon` (2026-11-25). It used the
cross-encoder ordering, which is the current `rag-rerank` arm after the
five-arm split. The current fusion-order `rag` arm has retrieval metrics but no
reviewed generation run. The `rag-graph` arm has no trace at all, so it cannot
run.

The generation deltas on the reviewed runs:

```text
evidenceGain = oracle - raw          = 0.68 - 0.16 = +0.52
systemGain   = rag    - raw          = 0.46 - 0.16 = +0.30
retrievalGap = oracle - rag          = 0.68 - 0.46 = +0.22
rerankGain   = rag-rerank - rag      = not measured (no reviewed fusion run)
graphGain    = rag-graph  - rag-rerank = not measured (no graph trace)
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
fusion arm orders those 12 by the recorded RRF score; the reranked arm uses the
cross-encoder order. The 50-candidate list is a diagnostic ceiling, not an arm.

| Metric              | Fusion top 12 | Reranked top 12 | Delta (rerank - fusion) |
| ------------------- | ------------: | --------------: | ----------------------: |
| Recall@1            |        0.1300 |          0.2267 |                 +0.0967 |
| Recall@5            |        0.4800 |          0.5167 |                 +0.0367 |
| Recall@10           |        0.6467 |          0.6167 |                 -0.0300 |
| Precision@5         |        0.1080 |          0.1160 |                 +0.0080 |
| Precision@10        |        0.0740 |          0.0700 |                 -0.0040 |
| MRR                 |        0.3163 |          0.4104 |                 +0.0941 |
| nDCG@10             |        0.3758 |          0.4380 |                 +0.0622 |
| Candidate recall@20 |        0.7367 |          0.7367 |                       0 |
| Candidate recall@50 |        0.7833 |          0.7833 |                       0 |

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
passages both ways and prints the table above.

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
when the same 12 recorded passages are ordered by RRF (`0.6467`). The pair
reproduces exactly, and the reranker **lowers Recall@10 by 3.00 points**.

An earlier version of this document compared a 50-candidate fusion list
(Recall@10 `0.5100`) with a 12-passage reranked list (`0.6167`) and concluded
that the reranker raised Recall@10. That was an unequal-depth comparison. The
fusion arm, as the `rag` benchmark arm actually reads it, returns 12 passages;
the 50-candidate list is only the diagnostic ceiling. `benchmark retrieval
compare` now scores both orderings over the same 12 chunks.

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

| Change                     | Default | Effect on the 50-question set                              |
| -------------------------- | ------- | ---------------------------------------------------------- |
| `RETRIEVAL_DEDUPE`         | `true`  | +2.0 pp evidence R@10, removes the duplicate evidence slot |
| `RETRIEVAL_QUERY_VARIANTS` | `false` | Arabic candidate recall +10 pp, Arabic evidence MRR −46%   |

Under those defaults, on 50 questions (fr 30, en 10, ar 10), rerank order:
candidate exact recall@50 80.33%, candidate evidence recall@50 89.33%, exact
R@10 54.67%, evidence R@10 62.67%, evidence MRR 0.4477, evidence nDCG@10 0.4683.
The full table, the per-language split, and the paired fusion-versus-rerank
analysis are in [`RAG_BASELINE.md`](./RAG_BASELINE.md) §Hybrid measurement; the
decision rule for the two flags is in [`RETRIEVAL.md`](./RETRIEVAL.md)
§Evaluation.

The graph arm was then scored as a second 2x2 over dedupe, variants off. With
dedupe on, graph-on raises evidence R@10 from 62.67% to 64.67% and exact R@10
from 54.67% to 58.67%; with dedupe off, evidence R@10 rises from 60.67% to
64.67%. Paired per-question intervals include zero on the dedupe cell, rank 1
never moves, and the attribution is one graph-supplied Arabic register row on a
metadata question, two RRF reshuffles, and one English cluster lost to a
different dedupe twin. The graph list shares the 50 fused slots, so it cannot
widen the rerank pool. Table, intervals and commands:
[`RETRIEVAL.md`](./RETRIEVAL.md) §Graph arm 2x2.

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
`iterative_scan = strict_order`, which moved the default cell from evidence R@10
60.67% to 62.67% and MRR 0.4264 to 0.4477. A wider budget (150 candidates) was
measured and rejected: lower recall and 3.2× the latency.

The remaining ceiling is candidate generation, not fusion. Under the current
defaults, 48 of 61 references (78.69% micro) reach candidate@50, across 12
questions; the same 13 references miss under both ground truths. Their ranks in
the two arms, measured at depth 1000, split into three bands: four at dense rank
49–99, five at 158–208, and four at 964 or absent from both arms. A dense rank of
49 contributes `1/109` to RRF, so it cannot reach the fused top 50 while dozens
of lexical hits outrank it — which is why the depth-150 run bought no candidates
despite tripling latency. The macro average (89.33%) and the micro average
(78.69%) are two summaries of the same 13 references; a question with one
reference scores 1.0 or 0.0, so macro weights single-reference questions more.

```bash
bun run retrieval:gold:v2
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- --out packages/benchmark/data/v2/experiments/dedupe.jsonl
bun run retrieval:report:v2 -- --trace packages/benchmark/data/v2/experiments/dedupe.jsonl \
  --out packages/benchmark/data/v2/experiments/report-dedupe.json --label dedupe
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
| Fusion top 12                                |              0.6584 |            0.3758 |
| Reranked top 12                              |              0.6262 |            0.4380 |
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

The generation arms need `GROQ_API_KEY` and consume quota:

```bash
bun run --cwd packages/benchmark benchmark raw run
bun run --cwd packages/benchmark benchmark oracle run
bun run --cwd packages/benchmark benchmark rag run
bun run --cwd packages/benchmark benchmark rag-rerank run
bun run --cwd packages/benchmark benchmark arms report
```

`rag-graph run` exits with an error until
`packages/benchmark/data/v1/retrieval-trace-graph.jsonl` exists. That is
intentional: the arm must never fall back to the hybrid trace and report a graph
number measured without a graph. The v2 graph traces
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
