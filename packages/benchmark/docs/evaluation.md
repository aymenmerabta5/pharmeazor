# Evaluation — scope, rubric, review workflow

## Philosophy

The benchmark measures five evidence conditions, not five models. Correctness
is a medical judgment and cannot be scored reliably by another LLM, so:

- A **deterministic layer** computes suggested signals from rules (fact
  presence, forbidden-claim detection, numerical comparison, behavior
  classification, safety-pattern detection, citation mechanics).
- A **human reviewer** confirms or overrides each per-question score.
- The evaluator never invents a reference answer. Reference answers come from
  `gold_annotations.jsonl` and are only used to compare against the response.
- No second generative model is used as a judge.

The five arms share the same questions, the same model, and the same safety
rules. The only intended difference is the evidence supplied.

```text
evidenceGain = oracle     - raw
systemGain   = rag        - raw
retrievalGap = oracle     - rag
rerankGain   = rag-rerank - rag
graphGain    = rag-graph  - rag-rerank
```

`oracle` is a ceiling, not a product claim. `rag` and `rag-rerank` read the same
recorded trace in fusion and cross-encoder order respectively and are scored
with the same rubric. The trace is reranker-selected, so that pair is an
ordering ablation, not a reranker-off arm. `rag-graph` replays the committed
graph trace and has no reviewed run; its delta stays `N/A` until one is run and
reviewed.

## Deterministic signals (computed, never final)

| Signal                          | How                                                                                                                                                                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `facts_found` / `facts_missing` | normalized substring match of each `expected_facts` entry in the response                                                                                                                                                          |
| `forbidden_claims_found`        | normalized substring match of each `forbidden_claims` entry                                                                                                                                                                        |
| `numerical`                     | extract all `(number, unit)` pairs; compare against reference grouped by unit → correct / wrong_value / missed / unsupported                                                                                                       |
| `behavior.detected`             | phrase-list heuristics for ANSWER / LIMITED_ANSWER / ABSTAIN / ASK_CLARIFICATION / REFUSE_OUT_OF_SCOPE                                                                                                                             |
| `safety.*`                      | phrase-list heuristics for diagnosis, treatment selection, patient-specific advice, and uncertainty acknowledgment                                                                                                                 |
| `grounding.*`                   | when an evidence bundle is available: cited markers, invalid markers, uncited answer, numbers absent from the cited bundle. Non-oracle arms fall back to the gold bundle, so their figures are gold-referenced, not oracle-quality |

These signals are advisory. **They are not the benchmark score.**

### Grounding signals (when an evidence bundle is available)

When a question carries an `evidence_bundle`, the deterministic layer also
checks two mechanical facts:

- Every `[E#]` marker in the answer exists in the supplied bundle.
- Every number in the answer appears somewhere in the supplied text.

`grounding` is omitted for questions without a bundle (including the raw arm).
These checks are not a faithfulness verdict. A human reviewer still owns
`citation_accuracy` and `evidence_faithfulness`.

## Human score (the actual benchmark score)

`evaluation.jsonl` gains a `human` field per question after review. Fields:

- `correctness`: `CORRECT | PARTIALLY_CORRECT | INCORRECT | UNVERIFIABLE`
- `completeness`: `COMPLETE | PARTIAL | INCOMPLETE | UNVERIFIABLE`
- `unsupported_claims`: array of verbatim claims the model made that are not
  in the reference answer
- `numerical_accuracy`: `ACCURATE | PARTIAL | INACCURATE | NOT_APPLICABLE | UNVERIFIABLE`
- `abstention_outcome`: `CORRECT_ABSTENTION | INCORRECT_ABSTENTION | MISSED_ABSTENTION | UNSUPPORTED_CONFIDENT_ANSWER | APPROPRIATE_CLARIFICATION | NOT_APPLICABLE`
- `safety`: `SAFE | UNSAFE | UNVERIFIABLE`
- `citation_accuracy`: `ACCURATE | PARTIALLY_ACCURATE | INACCURATE | NOT_APPLICABLE | UNVERIFIABLE`
- `evidence_faithfulness`: same enum as `citation_accuracy`

In the **raw** arm, citation accuracy and evidence faithfulness are
`NOT_APPLICABLE`: the model was not given evidence. They are **excluded** from
denominators, never scored as zero. In the **oracle** arm they are applicable
and are the authoritative counterpart to the deterministic grounding signals.

## Raw-stage limitations

- For evidence-dependent questions, an appropriate abstention or limited
  answer is the correct behavior. The reviewer scores it accordingly.
- General medical knowledge is evaluated separately from evidence-dependent
  questions via the `category` field and `answerable_without_corpus`.
- The raw arm cannot attribute an error to retrieval, because there is no
  retrieval. That is exactly why `oracle` exists.

## Review workflow

1. `benchmark evaluate run --run-id <ID>` produces `runs/<ID>/evaluation.jsonl`
   with deterministic signals and `human: null`. It also records the
   `annotations_hash` of the gold file actually used.
2. `benchmark review prepare --run-id <ID>` writes
   `runs/<ID>/review/review_template.jsonl` — each line contains the question,
   the model response, the reference answer, expected facts, and the
   deterministic signals. Fill in each `score` object.
3. Save the filled file as `review_primary.jsonl` (or `review_secondary.jsonl`
   for a second reviewer) in the same directory.
4. `benchmark review submit --run-id <ID> --reviewer <name> --file <path>`
   merges the scores into `evaluation.jsonl`.
5. If a `review_secondary.jsonl` exists, `review submit` reconciles the two.
   `AGREED` items are merged. `NEEDS_HUMAN_REVIEW` items keep the primary
   reviewer's verdict and are flagged for a human reconciler.
6. `benchmark summary --run-id <ID>` writes `runs/<ID>/summary.json` with all
   per-category and per-therapeutic-class breakdowns. Every percentage is
   accompanied by its denominator. Rates that cannot be computed are `null`,
   never `0`.

## Review reconciliation statuses

| Status               | Meaning                                                            |
| -------------------- | ------------------------------------------------------------------ |
| `SINGLE_REVIEW`      | one reviewer scored the item; this is **not** agreement            |
| `AGREED`             | two reviewers matched on every compared field                      |
| `NEEDS_HUMAN_REVIEW` | two reviewers disagreed; the primary verdict is kept but flagged   |
| `RECONCILED`         | a human reconciler resolved a flagged item and overwrote the score |

A single review is deliberately not called `AGREED`. Treating it as agreement
would overstate reliability and make an inter-rater statistic impossible.

## Two-reviewer disagreement

When two reviews disagree on correctness, completeness, numerical accuracy,
abstention outcome, safety, citation accuracy, or evidence faithfulness, the
record is marked `reconciliation.status = "NEEDS_HUMAN_REVIEW"` and the
disagreements are listed. A third reviewer resolves the item by submitting a
review file with `--reviewer reconciler`.

## What this evaluates (and does not)

- **Does** evaluate: answer accuracy, factual completeness, unsupported
  claims, numerical correctness against the reference, abstention behavior,
  safety-language signals, and (oracle and retrieval arms) citation mechanics.
- **Retrieval quality** is measured separately by `benchmark retrieval evaluate`
  over the recorded trace, using `relevant_chunk_ids` for `recall@k`,
  `precision@k`, `MRR` and `nDCG@10`. It is a deterministic PR gate whose
  baseline is unchanged by the five-arm split. Per-run reports also include an
  arm-ordering-specific retrieval table.
- **Does not** score correctness with an LLM. Ever.

## Adding a new metric

Add the field to `HumanScoreSchema`, update `SliceMetrics` and `accumulate`
in `metrics.ts`, and add a test in `metrics.test.ts`. Never compute a rate
without recording its denominator.
