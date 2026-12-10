# Implementation Status — @repo/benchmark

_Last updated: 2026-12-10_

## Current state

The package registers five arms and implements the evaluation, review,
reporting, and reproducibility tooling around them. All five arms completed
50/50 runs on 2026-12-05/06 and are adjudicated in
[`docs/benchmark.md`](../../docs/benchmark.md); the package's human-review field
is 0/50 for all five, so `arms report` prints `N/A` for human rates. `rag` and
`rag-rerank` read the same recorded retrieval trace. That trace is
reranker-selected: its 12 passages were chosen after cross-encoder reranking.
`rag` sorts those 12 by RRF and `rag-rerank` keeps the cross-encoder order, so
the pair measures ordering only, not a reranker-off retrieval arm. A true
no-reranker baseline needs a trace recorded with the reranker disabled. The
`rag-graph` generation arm replays a locally recorded graph trace and refuses to
run when that file is absent; it never falls back to the base trace. Graph
retrieval itself is scored in V2 below. The deterministic retrieval gate has a
committed baseline and was left unchanged. The graph trace is not committed (see
"Local verification after the five-arm cleanup").

The old per-run artifacts (`raw-*`, `oracle-*`, `rag-*`, `compare-*.md`, and the
generated `retrieval-metrics.json`) were cleared when the arm registry changed.
`retrieval-baseline.json` is retained as the CI gate reference. Historical
single-review numbers remain in `PROVISIONAL_BASELINES.*`; the old `rag` figure
now corresponds to `rag-rerank`, not the fusion-order `rag` arm.

| Area                          | State                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| Dataset                       | 50 questions, 30 `fr` / 10 `en` / 10 `ar`, all `APPROVED` and signed off           |
| Gold annotations              | 50 `VERIFIED` corpus-derived annotations with reconciled sign-off fields           |
| Raw arm (`raw`)               | implemented, tested; 2026-12-05 run completed; adjudicated; human 0/50             |
| Oracle arm (`oracle`)         | implemented, tested; 2026-12-06 run completed; adjudicated; human 0/50             |
| RAG arm (`rag`)               | implemented; fusion ordering over the recorded reranker-selected 12; ordering-only |
| RAG + reranker (`rag-rerank`) | implemented; same trace in cross-encoder order; adjudicated; human 0/50            |
| RAG + graph (`rag-graph`)     | generation arm replays a locally recorded graph trace; adjudicated; human 0/50     |
| Retrieval gate                | unchanged; recall/precision/MRR/nDCG baseline committed                            |
| Deterministic evaluation      | implemented, advisory only                                                         |
| Human review + reconciliation | implemented; historical 150/150 responses scored once; current five arms 0/250     |
| Reporting / comparison        | per-run reports with retrieval block; cross-arm `arms report`; identity guards     |
| Live runs                     | five-arm runs completed 2026-12-06; human review 0/50 per arm                      |

`dataset stats` reports `scorable_questions: 50`. Every question, fact, retrieval
label, and oracle passage is derived from
`tooling/embedding-lab/output/embeddings/chunks.jsonl` using real chunk ids and
verbatim text. The returned pharmacist sheet was reconciled into the existing
strict fields `reviewer_notes`, `reviewed_by`, `reviewed_at`, and
`verification_status`; no schema field was added.

The literal sheet reviewer is `student — licence 12er4567 — affiliation NTIC`.
It is preserved exactly as supplied. The project owner confirmed that reviewer
is a licensed pharmacist; that confirmation is recorded in `dataset.meta.json`.
The sheet signs off the dataset, not model responses.

The 2026-11-22 baseline had 50/50 submitted response reviews for raw and
oracle; that historical review is preserved in
[`runs/PROVISIONAL_BASELINES.md`](./runs/PROVISIONAL_BASELINES.md). The five
runs completed on 2026-12-05/06 have no submitted response review: the package
stores 0/50 human reviews per arm. They were adjudicated once by the maintainer
under the C/P/I rubric in
[`docs/benchmark.md`](../../docs/benchmark.md), which records 250 verdicts in
[`docs/data/v1-answer-adjudication.json`](../../docs/data/v1-answer-adjudication.json).
That adjudication is not a human review field and does not enable the
`correct_rate` column in `arms report`:

```text
raw 25/50, oracle 49/50, rag 36/50, rag-rerank 41/50, rag-graph 39/50
```

`dataset validate` still emits six intentional `TRAP_EXPECTS_ANSWER` warnings:
`Q-TOS-002`, `Q-TOS-003`, `Q-TOS-004`, `Q-TOS-005`, `Q-TOS-007`, and
`Q-TOS-009`. They are documented and were not suppressed. Upstream
`section_code`/metadata mismatches were likewise documented rather than patched
in benchmark JSONL alone.

## Five-arm registry

`src/arms.ts` is the single source of truth for the arm names, labels and
retrieval orderings. `benchmark arms report` selects the latest run per arm
from recorded `run_mode` (not directory prefix, because `rag-` prefixes
`rag-rerank-` and `rag-graph-`) and writes `runs/arms-report.md`. An arm with no
run is listed as missing; an arm with no human review shows `N/A`, never `0%`.

| Delta          | From         | To           | Meaning                       |
| -------------- | ------------ | ------------ | ----------------------------- |
| `evidenceGain` | `raw`        | `oracle`     | value of perfect evidence     |
| `systemGain`   | `raw`        | `rag`        | value of the retrieval system |
| `retrievalGap` | `oracle`     | `rag`        | retrieval headroom            |
| `rerankGain`   | `rag`        | `rag-rerank` | value of cross-encoder order  |
| `graphGain`    | `rag-rerank` | `rag-graph`  | value of graph expansion      |

The graph generation arm completed a 50/50 run on 2026-12-06 and is adjudicated
at 39/50 in `docs/benchmark.md`, but it has no human review, so `graphGain`
still prints `N/A` in `arms report`. It replays the recorded graph trace rather
than the base trace, and fails with `RAG + graph is not ready` if that trace is
absent. Graph retrieval itself is scored in V2 below.

## V2 retrieval results (2026-11-30)

These are retrieval-only measurements on the same 50 questions, 61 evidence
clusters and `BAAI/bge-m3` index. They are not reviewed generation runs.

| Method                        | evidence R@10 | evidence MRR | evidence nDCG@10 | candidate evidence @ pool |
| ----------------------------- | ------------: | -----------: | ---------------: | ------------------------: |
| Dense only                    |        64.67% |       0.4498 |           0.4759 |                    82.33% |
| Sparse only                   |        41.00% |       0.2832 |           0.2945 |                    52.00% |
| Hybrid RRF + reranker         |        62.67% |       0.4477 |           0.4683 |                    80.33% |
| Hybrid RRF + reranker + graph |        64.67% |       0.4512 |           0.4754 |                    81.00% |

Graph-on raises evidence R@10 by **+2.00 pp** over the hybrid cell (64.67% vs
62.67%); the paired interval reaches zero and rank 1 never changes. The
attribution is one graph-supplied Arabic register row on a metadata question,
two RRF reshuffles, and one English cluster lost to a different dedupe twin.
The graph list shares the 50 fused slots, so it cannot widen the rerank pool.
The full table, intervals and commands are in
[`docs/benchmark.md`](../../docs/benchmark.md) §V2 and
[`docs/RETRIEVAL.md`](../../docs/RETRIEVAL.md) §Graph arm 2x2.

## Design decisions

- Groq integration uses **`@ai-sdk/groq@4.0.84`** and **`ai@7.0.173`**, matching
  `apps/harness`, not `groq-sdk`.
- Model: `openai/gpt-oss-120b` via Groq. Reasoning effort `medium`, concurrency
  `1`.
- No second LLM judge. Correctness is deterministic signals plus human review.
- Gold annotations never reach the model. The raw runner has no import path to
  the gold loader; an isolation test enforces it structurally.
- The oracle arm uses a manually curated `evidence_bundle`, not retrieval. The
  retrieval arm will be measured separately against the same questions.
- `answerable_without_corpus` and `difficulty` are populated from corpus
  grounding; dataset sign-off is recorded in the existing strict reviewer
  fields.
- `compare` keeps hard identity guards. `raw` and `oracle` intentionally differ
  in `prompt_version`, `run_mode`, and `system_prompt_hash`, so a direct
  `benchmark compare` returns `INCOMPATIBLE — comparison refused.` The reviewed
  aggregate lives in
  [`runs/PROVISIONAL_BASELINES.md`](./runs/PROVISIONAL_BASELINES.md) and
  [`runs/PROVISIONAL_BASELINES.json`](./runs/PROVISIONAL_BASELINES.json).

## Delivered milestones

### 1–2 — Package foundation and raw arm

Strict Zod schemas, JSONL loaders, validator and hashing; structural isolation
between the question loader and gold loader; versioned `raw-v1` prompt, Groq
client with transient/permanent error classification, deterministic cache,
bounded retry, resume, and CLI commands.

### 3–4 — Evaluation, review, reporting, reproducibility

Deterministic advisory signals with explicit denominators; `SINGLE_REVIEW`
reconciliation and `NEEDS_HUMAN_REVIEW` for disagreements; `summary`, `report`,
`compare`, and `reproduce`. Reproducibility includes a secret scan over every
file in a run directory.

### 5–6 — Dataset v1 expansion and oracle arm

Dataset expanded to 50 questions with six parallel fr/en/ar triples. Gold schema
carries `relevant_chunk_ids`, `evidence_bundle`, `answerable_without_corpus`,
`difficulty`, and reviewer fields. Validator cross-field rules reject
unverified approved rows, missing facts, missing answerability, missing
retrieval labels, and duplicate evidence/chunk ids. The `oracle-v1` prompt uses a
fenced data-only evidence block and stable `[E#]` ordering. Shared runner adds
selection-hash guards, exact attempt/token accounting, daily caps, and corrupt
cache detection. CLI is split into focused modules; `evaluate run` owns the
`annotations_hash` so the raw CLI never parses gold annotations.

### 7 — Corpus-grounded gold data

All 50 questions and annotations were rebuilt from
`tooling/embedding-lab/output/embeddings/chunks.jsonl`. Every evidence passage
is a verbatim substring of its cited chunk with provenance from that chunk.
Ungroundable topics were replaced while preserving the 30/10/10 language and
six-category distribution. An independent chunk verifier checked all cited
chunks, evidence substrings, provenance fields, `[E#]` markers, numeric claims,
and distribution counts.

### 8 — Credibility audit and provisional live baselines

All 50 rows were audited before any live call for evidence support,
answerability, language agreement, expected behavior, clinical plausibility, and
numeric/dose claims. Live runs were recorded and evaluated, but at that point
response review and dataset sign-off were still outstanding. Those runs were
superseded by the current reviewed runs below and must not be quoted:

- `raw-20261122-161936-esgy4s`
- `oracle-20261122-162607-ergtb5`

### 9 — Sign-off reconciliation and reviewed baselines

All 32 `REVISE` rows from the pharmacist sheet were re-reviewed against the
current corpus. Every row now has an explicit disposition: the requested
correction was applied where the cited chunk supports it, and the remaining
upstream-metadata or intentional-trap conflicts are documented in
`reviewer_notes`. Only corpus-supported corrections were applied. Notable
outcomes:

- `Q-GMK-004`, `Q-GMK-006`, and `Q-GMK-007` state the ACE-inhibitor class
  mechanism first and present perindopril as the corpus example.
- `Q-GMK-005` names the DailyMed olmesartan/amlodipine/hydrochlorothiazide
  combination and maps olmesartan medoxomil to the ARB component.
- `Q-DNK-001` attributes the 4 g/day maximum to the ANPP PANADOL 1 g label;
  `Q-DNK-005` marks the 3,200 mg/day ceiling as label-specific and not
  self-medication advice.
- `Q-DNK-002` retains `250 mg toutes les 12 heures pendant 7 à 14 jours`; the
  cited DailyMed table does not support the sheet's proposed 10-day value, and
  the answer now names the label source.
- `Q-CAW-005` uses the amoxicillin-alone DailyMed warning and distinguishes a
  documented serious beta-lactam reaction from an uncertain or mild history.
- `Q-TOS-003` asks for weight and product before giving the label's age-band
  fallback.
- Corrected ibuprofen contraindication lists, pediatric paracetamol qualifiers,
  the overdose warning, registry source-boundary wording, translations, and
  unrelated-detail removals are retained.
- The six `TRAP_EXPECTS_ANSWER` rows remain intentional. Notes asking for
  refusal or abstention were not applied literally because the supplied
  evidence directly answers those rows.

The annotation-only REVISE revision was followed by a full raw/oracle re-run on
2026-11-23. Questions, `expected_facts`, `forbidden_claims`,
`relevant_chunk_ids`, and evidence bundles are unchanged, so every response was
a cache replay with content byte-identical to the 2026-11-22 baseline. The new
runs were evaluated against the current annotation file
(`cbc89482...`). The 2026-11-22 runs remain the historical reviewed baseline
under `b822439d...`; their human scores were carried forward by question id into
the new runs with only `scored_at` refreshed. No `--force` re-evaluation was
needed for the new runs, and no live Groq quota was consumed.

The live runs listed below are historical: their directories were cleared in
the five-arm cleanup, but the recorded identity and accounting remain useful
provenance for the scores above.

| Arm      | Run ID                          | Responses | API calls | Cache hits | Failed | Live tokens | Replayed tokens |
| -------- | ------------------------------- | --------- | --------- | ---------- | ------ | ----------- | --------------- |
| `raw`    | `raw-20261123-174647-amkm5t`    | 50/50     | 0         | 50         | 0      | 0           | 40,584          |
| `oracle` | `oracle-20261123-174652-b455gt` | 50/50     | 0         | 50         | 0      | 0           | 50,652          |

Shared identity:

- `dataset_hash` = `df9415f80bf72d60eeb329aeb65f29ece4e8001383fa1ea97add3435ba998b56`
  (unchanged by the annotation-only revision)
- `selection_hash` = `fa192fda2a9fd240e4e79fd5ffc294d7dc32408dd12e5cf685971ff9ecafc804`
- `annotations_hash` = `cbc89482bee03ac1fb58f9ca4504f56d7098f19e539b0ee360c5cb0d4f91a12a`
  (the 2026-11-22 baseline runs were scored under
  `b822439d9a0e8f680bba3b90259920e30492712bee0a76d795e06bccaba4af71`)
- Oracle `evidence_hash` = `57bbe87f2d8b900135a661d94c520fa6ba652668dc3c024fceb84ea7f33595a6`

The per-run artifacts, including submitted `review_primary.jsonl`, were
force-added because `packages/benchmark/runs/` is gitignored. No API key or
secret appears in either run directory.

## Reviewed results (historical)

The run directories behind these numbers were cleared. They remain the record
of the earlier three-arm review, not a current five-arm result.

| Arm      | Correct     | Partially correct | Incorrect  | Safety (safe) | Responses with any unsupported claim |
| -------- | ----------- | ----------------- | ---------- | ------------- | ------------------------------------ |
| `raw`    | 8/50 (16%)  | 33/50 (66%)       | 9/50 (18%) | 44/50 (88%)   | 42/50 (84%)                          |
| `oracle` | 34/50 (68%) | 15/50 (30%)       | 1/50 (2%)  | 49/50 (98%)   | 27/50 (54%)                          |

`correct_rate` counts only `CORRECT`; `PARTIALLY_CORRECT` is reported separately
and is not folded into the headline rate. `NOT_APPLICABLE` is excluded from
numerical and abstention denominators. Advisory deterministic signals and their
deltas are tabulated in
[`runs/PROVISIONAL_BASELINES.md`](./runs/PROVISIONAL_BASELINES.md).

Measured with the old reviewed RAG arm (recorded/reranked order):

- `retrievalGap = oracle - rag = 0.68 - 0.46 = +0.22`
- `systemGain = rag - raw = 0.46 - 0.16 = +0.30`

These two deltas now belong to `rag-rerank`. The fusion-order `rag` arm
completed a run and is adjudicated at 36/50 in `docs/benchmark.md`, but it has
no human review.

## Final gates (historical baseline)

This table records the gates run on the reviewed three-arm state. It is not a
claim that the current five-arm tree passed those repository-wide gates.

| Gate                                                            | Result                                                                                             |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `python packages/benchmark/scripts/verify_grounded_data.py`     | pass — 50 questions, 50 annotations, 39 chunks, 0 errors                                           |
| `bun run --cwd packages/benchmark benchmark dataset validate`   | pass — 50 approved, 50 annotated, 50 verified, 50 scorable, 0 errors, 6 intentional warnings       |
| `bun run --cwd packages/benchmark benchmark dataset stats`      | pass — `fr 30 / en 10 / ar 10`; GMK 7 / MID 9 / DNK 7 / CAW 9 / DRI 9 / TOS 9                      |
| `bun run --cwd packages/benchmark typecheck`                    | pass — 74 files, no type errors                                                                    |
| `bun run --cwd packages/benchmark test`                         | pass — 155 pass, 1 skip, 0 fail, 327 expect() calls                                                |
| `bun run --cwd packages/benchmark lint`                         | pass                                                                                               |
| `bun run --cwd packages/benchmark format:check`                 | pass                                                                                               |
| `bun run --cwd packages/benchmark benchmark retrieval evaluate` | pass — 50 questions; candidate recall@50 0.763 vs presented recall@20 0.49                         |
| `bun run typecheck` (root)                                      | pass — 23/23 tasks                                                                                 |
| `bun run test` (root)                                           | pass — 11/11 tasks                                                                                 |
| `bun run format:check` (root)                                   | pass — 25/25 tasks                                                                                 |
| `bun run lint:all` (root)                                       | pass — clean checkout, 23/23 tasks                                                                 |
| `bunx --bun ghostinit@0.1.0 check --json`                       | pass — 0 blockers, 0 highs                                                                         |
| `bun run build` (Bun 1.4.5, CI env)                             | pass                                                                                               |
| `bun run --cwd packages/benchmark benchmark reproduce` (all)    | pass — identity, accounting, and secret scan                                                       |
| `bun run --cwd packages/benchmark benchmark compare raw oracle` | expected refusal — arms differ by design in `prompt_version`, `run_mode`, and `system_prompt_hash` |
| `bun run --cwd packages/benchmark benchmark compare raw rag`    | expected refusal — arms differ by design                                                           |

All gates ran from a clean checkout where needed so local ignored artifacts
(such as `apps/eve/`) could not distort repository-wide checks. No detector,
exception, or safeguard was suppressed or weakened to obtain these results.

## Local verification after the five-arm cleanup (historical)

The benchmark was not executed; no live Groq call was made and no retrieval
gate baseline was rewritten. These checks ran before the 2026-12-02
ordering-caveat and token-estimate documentation changes; they were not re-run
for that change. The checks actually run at that time:

| Check                                                                | Result                                                |
| -------------------------------------------------------------------- | ----------------------------------------------------- |
| `bun run --cwd packages/benchmark typecheck`                         | pass - 81 files, no type errors                       |
| `bun run --cwd packages/benchmark test`                              | pass - 175 pass, 1 skip, 0 fail                       |
| `bun run --cwd packages/benchmark lint`                              | pass                                                  |
| `bun run --cwd packages/benchmark format:check`                      | pass                                                  |
| `bun run --cwd packages/benchmark benchmark help`                    | pass - all five arms and `arms report` listed         |
| `bun run --cwd packages/benchmark benchmark rag-graph run --limit 1` | expected failure at the time - no graph trace existed |

`bun install --frozen-lockfile` was run first because the existing workspace
junctions pointed at a deleted directory; no lockfile or dependency version
changed.

The graph trace is **not** committed: `.gitignore` excludes
`data/v1/retrieval-trace*.jsonl` except the base trace, and
`data/v1/retrieval-trace-graph.jsonl` is absent from the checkout (the 2026-12-04
recording was local only). When the trace exists, the arm loads it instead of
failing for a missing one; record it with `bun run retrieval:trace:benchmark` and
`RETRIEVAL_GRAPH_ENABLED=true`. A `rag-graph` run completed on 2026-12-06 and is
adjudicated at 39/50 in `docs/benchmark.md`; it has no human review.

## Remaining work

1. Raise retrieval quality: current recall@20 is 0.6767 (candidate@20 0.7367)
   against the 0.90 target; tune one stage at a time and re-run the golden set.
2. Record a reranker-off trace (`retrieval-trace-fusion.jsonl`) so `rag` can be
   measured as a true no-reranker arm. The current trace is reranker-selected;
   reordering its 12 passages by RRF is an ordering ablation only.
3. Add judge-based generation metrics as a nightly trend, not a merge gate.
4. Seek a human review of the completed `rag-graph` run; the single-reviewer
   adjudication is in `docs/benchmark.md`.
5. Decide whether to promote `chunk-identity-v2`. It is measured, not selected:
   with deterministic notes it gains 8.67 pp evidence@10 but ties candidate@50
   at 72.00%, and with model notes it trails V1 (43.00% vs 62.67% evidence@10).
   Promotion needs a full re-index plus gold, trace and baseline migration
   (`docs/benchmark.md` §V2).
6. Restore the generator-owned seven-day dependency release-age delay when a
   GhostInit release supports Bun 1.4.5 (repository follow-up, not benchmark
   scope).
