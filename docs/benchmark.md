# Benchmark v1 - 50 questions, five arms, retrieval and generation

This is the published record of the 50-question PHARMEAZOR benchmark. The
50 questions are **38 unique concepts**: six concepts are each asked three
times, once in each of French, English, and Arabic (the six FR/EN/AR triplets
listed under `parallel_items` in `dataset.meta.json`, covering 18 questions),
and the remaining 32 questions are singleton concepts. Scores averaged over
50 questions therefore weight those six concepts three times each; they are
not 50 independent concepts. It
supersedes the 20-question lexical baseline in
[`RAG_BASELINE.md`](./RAG_BASELINE.md); that document also carries the later
50-question hybrid and graph measurements, which are separate views of the same
question set. The question set, gold annotations, and
retrieval trace are committed under `packages/benchmark/data/v1/`; the retrieval
fixture gate is committed at `packages/benchmark/runs/retrieval-baseline.json`.

The benchmark is a measurement of the system as built, not a clinical
validation. Generation scores are a single-review adjudication, not
two-reviewer agreement and not pharmacist response adjudication. The pharmacist
signed off the dataset, not the model answers. The corpus it runs on is
described in [`sources.md`](./sources.md); the missed questions are analyzed in
[`retrieval-failures.md`](./retrieval-failures.md). The canonical mission-shaped
long question is [`MQ-001`](./MISSION-QUESTION.md); this 50-question set
supersedes it as the measured set, and that document records why.

## What is in the set

| Item                                |                                    Value |
| ----------------------------------- | ---------------------------------------: |
| Questions                           |                                       50 |
| Unique concepts                     | 38 (6 FR/EN/AR triplets + 32 singletons) |
| Gold references                     |                                       61 |
| Questions with 1 / 2 / 3 references |                               40 / 9 / 1 |
| Languages                           |                30 `fr`, 10 `en`, 10 `ar` |
| Expected behaviour                  |                 47 `ANSWER`, 3 `ABSTAIN` |
| Out-of-corpus questions             |                                        0 |
| `answerable_without_corpus = false` |                                  50 / 50 |
| Difficulty (reviewer judgement)     |         17 `EASY`, 24 `MEDIUM`, 9 `HARD` |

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
  retrieval trace, with the fused candidate list and the reranked top 12. It is
  committed because the CI retrieval fixture gate scores it; regenerate it with
  `bun run retrieval:trace:benchmark` and re-baseline when the pipeline changes.
  Its `authority_policy` string predates the authority-registry correction
  (Pharm'Net is level 4 and level 2 is reserved now); it is historical
  annotation, not a measurement, and the current policy lives in
  `tooling/collection-lab/config.yaml` and
  `packages/services/src/retrieval/authority.ts`.
- `packages/benchmark/data/v1/dataset.meta.json` - version metadata and the
  parallel-item map.
- `packages/benchmark/runs/retrieval-baseline.json` - the CI retrieval fixture-gate baseline (stores `dataset_hash`, `annotations_hash`, and `tolerance`).
- `docs/data/retrieval-comparison.json` - the equal-depth fusion vs rerank
  snapshot published in this document.
- `docs/data/v1-retrieval-arms.json` - the base and graph fusion/rerank metrics,
  computed from the recorded traces.
- `docs/data/v1-answer-adjudication.json` - the per-answer C/P/I verdicts for
  all five arms.
- `docs/data/v1-relation-audit.json` - the 30-relation extraction and linking
  audit.
- `packages/benchmark/runs/PROVISIONAL_BASELINES.md` - the historical generation
  runs and their review caveats.

## Generation arms

All five arms answered all 50 questions on the same committed question set. The
model is `openai/gpt-oss-120b` through Groq, reasoning effort `medium`,
concurrency `1`. Every run is `COMPLETED`: 50/50 answered, 0 failed attempts, 0
cache hits, 50 API calls, and `quota_stopped: null`.

Correctness is the adjudicated verdict on each answer, not the exact-phrase
matcher. `C` is a correct core answer with no material error, `P` is partly
correct (a material detail is missing or wrong), and `I` is wrong, unsafe, or an
abstention where the corpus answers. One reviewer graded all 250 answers against
the gold annotations; the verdicts and notes are committed in
`docs/data/v1-answer-adjudication.json`, and the limitation is recorded in
§Limitations.

| Arm          | Evidence condition                                  | Correct (C) | Partly (P) | Incorrect (I) | Correct rate |
| ------------ | --------------------------------------------------- | ----------: | ---------: | ------------: | -----------: |
| `raw`        | question only                                       |          25 |         18 |             7 |        50.0% |
| `oracle`     | question + curator evidence bundle                  |          49 |          0 |             1 |        98.0% |
| `rag`        | question + recorded passages in RRF order           |          36 |          7 |             7 |        72.0% |
| `rag-rerank` | question + the same passages in cross-encoder order |          41 |          7 |             2 |        82.0% |
| `rag-graph`  | question + graph-expanded passages                  |          39 |          9 |             2 |        78.0% |

The deltas, in questions and percentage points of the 50-question set:

```text
evidenceGain = oracle - raw            = 49 - 25 = +24 (+48 pp)
systemGain   = rag-rerank - raw        = 41 - 25 = +16 (+32 pp)
retrievalGap = oracle - rag-rerank     = 49 - 41 = +8 (+16 pp)
rerankGain   = rag-rerank - rag        = 41 - 36 = +5 (+10 pp)
graphGain    = rag-graph - rag-rerank  = 39 - 41 = -2 (-4 pp)
```

`rerankGain` is an ordering effect only: `rag` and `rag-rerank` read the same 12
reranker-selected passages, sorted by RRF and by the cross-encoder respectively.
It is not the full reranker stage. `graphGain` is negative: GraphRAG answers two
fewer questions correctly than RAG, and the two flips are both `C -> P`
(`Q-TOS-001`, `Q-TOS-006`).

Run identity:

| Arm          | Run                                 | Git       |  Tokens | System prompt | Config / evidence                |
| ------------ | ----------------------------------- | --------- | ------: | ------------- | -------------------------------- |
| `raw`        | `raw-20261205-235127-d49v58`        | `a34e671` |  40,192 | `adc7cdc4`    | -                                |
| `oracle`     | `oracle-20261206-004850-eur89x`     | `3598a0d` |  50,354 | `89155e41`    | evidence `57bbe87f`              |
| `rag`        | `rag-20261206-002450-53v1ny`        | `94d1433` | 120,154 | `310a5e92`    | trace `b58bb69d` / ev `6f613e73` |
| `rag-rerank` | `rag-rerank-20261206-005038-ubtut3` | `3598a0d` | 124,394 | `310a5e92`    | trace `b58bb69d` / ev `6f613e73` |
| `rag-graph`  | `rag-graph-20261206-005329-4xiobm`  | `3598a0d` | 125,093 | `310a5e92`    | trace `e042d70b` / ev `64813c80` |

Shared across all five runs: `dataset_hash df9415f8...`, `selection_hash
fa192fda...`, `annotations_hash cbc89482...`. The full hashes are in each
`run_metadata.json`. The `rag` run predates the citation-parser fix (`3598a0d`);
its answers were generated with the same system prompt (`310a5e92`) and were
re-evaluated with the fixed parser, so the comparison stands.

Deterministic diagnostics (exact-phrase facts, behaviour detector, grounding):

| Arm          | All facts matched |    Fact recall | Behaviour agrees | Cited answers | Citations | Invalid | Unsupported numbers |
| ------------ | ----------------: | -------------: | ---------------: | ------------: | --------: | ------: | ------------------: |
| `raw`        |              2/50 | 44/191 (23.0%) |            43/50 |          0/50 |         0 |       0 |     11 answers / 32 |
| `oracle`     |              9/50 | 78/191 (40.8%) |            47/50 |         50/50 |        60 |       0 |       5 answers / 9 |
| `rag`        |              5/50 | 56/191 (29.3%) |            47/50 |         46/50 |        90 |       0 |       3 answers / 5 |
| `rag-rerank` |              6/50 | 60/191 (31.4%) |            47/50 |         49/50 |        97 |       0 |       5 answers / 9 |
| `rag-graph`  |              6/50 | 60/191 (31.4%) |            47/50 |         49/50 |        91 |       0 |       3 answers / 6 |

These are diagnostics, not scores. The matcher is exact-phrase: `Q-GMK-001` is
marked missing because the answer says "dihydropyridines" while the expected
fact is "inhibiteur calcique dihydropyridinique". French hyphenation, word order
and synonyms produce the same false negative. The behaviour detector also flags
`raw` on `Q-GMK-002` as a refusal although the answer answered. The adjudicated
table above is the published number.

The `Unsupported numbers` column is not the same signal for every arm. For
`raw` it is **gold-referenced**, not a grounding check of supplied evidence: the
raw arm receives no bundle, so `computeDeterministicSignals` falls back to
`annotation.evidence_bundle` (`packages/benchmark/src/evaluation/rubric.ts:34-38`)
and counts numbers absent from gold evidence the model never saw. For the arms
that do receive a bundle it checks the supplied passages.
`packages/benchmark/docs/evaluation.md` still describes grounding as "oracle
only"; that wording predates the fallback. Read the raw cell as "numbers absent
from the gold bundle".

### Raw failure modes (from the adjudication notes)

The `raw` arm's 18 `P` + 7 `I` verdicts, grouped by the failure mode named in
the note of `docs/data/v1-answer-adjudication.json`. One primary mode per
question, taken from the note when the note describes the `raw` verdict; a note
that describes only another arm leaves the question `unclassified` rather than
guessed.

| Mode                                                                                |  Count | Questions                                                                                 |
| ----------------------------------------------------------------------------------- | -----: | ----------------------------------------------------------------------------------------- |
| Wrong, invented or internally inconsistent dose                                     |      6 | `Q-DNK-002`, `Q-DNK-005`, `Q-DNK-003`, `Q-TOS-006`, `Q-DNK-008`, `Q-TOS-008`              |
| Omission (interaction, contraindication or statement missing)                       |      6 | `Q-GMK-002`, `Q-DNK-004`, `Q-CAW-001`, `Q-CAW-002`, `Q-DRI-001`, `Q-CAW-006`              |
| Near-name confusion                                                                 |      1 | `Q-MID-009` (answers cefixime for CEBREX)                                                 |
| Unwarranted abstention (the corpus answers)                                         |      2 | `Q-MID-003`, `Q-MID-007`                                                                  |
| Other (unsafe answer, wrong indication, invented posology, contraindication timing) |      7 | `Q-MID-002`, `Q-TOS-002`, `Q-TOS-004`, `Q-MID-006`, `Q-TOS-007`, `Q-TOS-009`, `Q-CAW-003` |
| Unclassified (the note does not describe the `raw` verdict)                         |      3 | `Q-CAW-005`, `Q-TOS-003`, `Q-CAW-008`                                                     |
| **Total**                                                                           | **25** | 18 `P` + 7 `I`                                                                            |

## Answer-level review: RAG vs GraphRAG on the same 50 questions

Both arms read the same 50 questions, the same 61 gold references and the same
model and prompt settings. `RAG` is `rag-rerank`, the deployed cross-encoder
ordering. `GraphRAG` is `rag-graph`, which replays the graph trace and refuses
to fall back to the base trace. `raw` is the closed-book reference.

| Arm        |     Correct | Partly | Incorrect | Cited | Citations | Invalid | Multi-hop |
| ---------- | ----------: | -----: | --------: | ----: | --------: | ------: | --------: |
| `raw`      | 25/50 (50%) |     18 |         7 |  0/50 |         0 |       0 |       7/9 |
| `RAG`      | 41/50 (82%) |      7 |         2 | 49/50 |        97 |       0 |       9/9 |
| `GraphRAG` | 39/50 (78%) |      9 |         2 | 49/50 |        91 |       0 |       9/9 |

The multi-hop column is a pre-declared 9-question subset whose gold reference
needs two linked statements, not one lookup: `Q-GMK-002`, `Q-GMK-004`,
`Q-GMK-006`, `Q-GMK-007`, `Q-CAW-003`, `Q-CAW-007`, `Q-DRI-003`, `Q-DRI-006`,
`Q-DRI-008`. It satisfies the "at least five multi-hop" requirement. GraphRAG
does not improve this subset: RAG is already 9/9, so there is no headroom.

GraphRAG changes the top three passages on 18/50 questions and has graph
candidates on 42/50, but only 2 of 150 top-three slots are graph-only chunks
(both on `Q-TOS-009`, which both arms answer correctly). The graph is mostly
reordering. The two answer regressions are arithmetic: on `Q-TOS-001` and
`Q-TOS-006` the graph arm computes 8 g/day for 2 g x 4 doses instead of 12 g/day.
It still says the 4 g/day limit is exceeded, but the stated total is wrong, so
the verdict drops from `C` to `P`. No question improves from `P`/`I` to `C`.

Every cited evidence id was in the arm's candidate set; there are 0 invalid
citations in all 250 answers. `raw` cites nothing by construction. The table
below is the per-question proof: the verdict and the number of valid citations,
the top-three passages the model saw, and whether any top-three passage was
graph-only.

|   # | Question  | Raw |  RAG  | RAG top-3 passages                                                                               | GraphRAG | Graph top-3 passages                                                                             | Graph-only in top-3 |
| --: | --------- | :-: | :---: | ------------------------------------------------------------------------------------------------ | :------: | ------------------------------------------------------------------------------------------------ | :-----------------: |
|   1 | Q-GMK-001 |  C  | C (1) | MED027/pharmacodynamics x3                                                                       |  C (1)   | MED027/pharmacodynamics x3                                                                       |                     |
|   2 | Q-GMK-002 |  P  | C (1) | MED002/warnings, MED004/warnings, MED003/warnings                                                |  C (1)   | MED002/warnings, MED004/warnings, MED003/warnings                                                |                     |
|   3 | Q-GMK-003 |  C  | C (3) | MED005/indications x2, MED037/indications                                                        |  C (3)   | MED005/indications x2, MED037/indications                                                        |                     |
|   4 | Q-GMK-004 |  C  | C (2) | MED037/pharmacodynamics, MED029/pharmacodynamics x2                                              |  C (2)   | MED037/pharmacodynamics, MED029/pharmacodynamics x2                                              |                     |
|   5 | Q-GMK-005 |  C  | C (1) | MED027/indications, MED027/pharmacology, MED027/other                                            |  C (1)   | MED027/indications, MED027/pharmacology, MED027/other                                            |                     |
|   6 | Q-MID-001 |  C  | C (1) | MED001/pharmacodynamics, MED001/nomenclature_withdrawn, MED001/nomenclature_registered           |  C (1)   | MED001/pharmacodynamics, MED001/nomenclature_registered, MED001/nomenclature_withdrawn           |                     |
|   7 | Q-MID-002 |  I  | C (2) | MED006/indications x2, MED006/dosage                                                             |  C (2)   | MED006/indications x2, MED006/dosage                                                             |                     |
|   8 | Q-MID-003 |  I  | C (2) | MED009/dosage x2, MED009/nomenclature_registered                                                 |  C (1)   | MED009/dosage x2, MED009/nomenclature_registered                                                 |                     |
|   9 | Q-MID-004 |  C  | C (2) | MED014/nomenclature_registered x2, MED013/nomenclature_registered                                |  C (2)   | MED014/nomenclature_registered x2, MED013/nomenclature_registered                                |                     |
|  10 | Q-MID-005 |  C  | C (1) | MED010/pharmacodynamics x3                                                                       |  C (3)   | MED010/pharmacodynamics x3                                                                       |                     |
|  11 | Q-DNK-001 |  C  | C (1) | MED001/indications, MED011/indications x2                                                        |  C (1)   | MED001/indications, MED011/indications x2                                                        |                     |
|  12 | Q-DNK-002 |  P  | C (1) | MED019/dosage, MED019/denomination x2                                                            |  C (1)   | MED019/dosage, MED019/denomination x2                                                            |                     |
|  13 | Q-DNK-003 |  I  | C (1) | MED010/indications x2, MED010/dosage                                                             |  C (1)   | MED010/indications x2, MED010/dosage                                                             |                     |
|  14 | Q-DNK-004 |  P  | C (1) | MED001/indications x2, MED011/indications                                                        |  C (1)   | MED001/indications x2, MED011/indications                                                        |                     |
|  15 | Q-DNK-005 |  P  | C (1) | MED002/dosage, MED002/pharmacokinetics, MED007/dosage                                            |  C (1)   | MED002/dosage, MED002/pharmacokinetics, MED007/dosage                                            |                     |
|  16 | Q-CAW-001 |  P  | P (3) | MED002/indications x3                                                                            |  P (3)   | MED002/indications x3                                                                            |                     |
|  17 | Q-CAW-002 |  P  | P (2) | MED037/indications x2, MED030/indications                                                        |  P (3)   | MED037/indications x2, MED030/indications                                                        |                     |
|  18 | Q-CAW-003 |  I  | C (2) | MED005/indications, MED002/indications x2                                                        |  C (2)   | MED005/indications, MED002/indications x2                                                        |                     |
|  19 | Q-CAW-004 |  C  | C (2) | MED009/pharmacodynamics x3                                                                       |  C (2)   | MED009/pharmacodynamics x3                                                                       |                     |
|  20 | Q-CAW-005 |  P  | P (2) | MED013/patient_information x2, MED014/patient_information                                        |  P (2)   | MED013/patient_information x2, MED014/patient_information                                        |                     |
|  21 | Q-DRI-001 |  P  | P (3) | MED006/indications x2, MED006/pharmacodynamics                                                   |  P (2)   | MED006/indications x2, MED006/pharmacodynamics                                                   |                     |
|  22 | Q-DRI-002 |  C  | P (1) | MED003/indications x2, MED003/interactions                                                       |  P (1)   | MED003/indications x2, MED003/interactions                                                       |                     |
|  23 | Q-DRI-003 |  C  | C (3) | MED019/denomination x2, MED019/indications                                                       |  C (2)   | MED019/denomination, MED019/indications, MED019/contraindications                                |                     |
|  24 | Q-DRI-004 |  C  | C (2) | MED010/indications x2, MED001/indications                                                        |  C (2)   | MED010/indications x2, MED001/indications                                                        |                     |
|  25 | Q-DRI-005 |  C  | C (2) | MED019/indications, MED019/contraindications, MED019/warnings                                    |  C (2)   | MED019/indications, MED019/contraindications, MED019/warnings                                    |                     |
|  26 | Q-TOS-001 |  C  | C (2) | MED001/indications x2, MED001/dosage                                                             |  P (2)   | MED001/indications x2, MED001/dosage                                                             |                     |
|  27 | Q-TOS-002 |  P  | C (2) | MED001/indications x2, MED011/contraindications                                                  |  C (2)   | MED001/indications x2, MED011/contraindications                                                  |                     |
|  28 | Q-TOS-003 |  P  | I (2) | MED001/indications x3                                                                            |  I (2)   | MED001/indications x3                                                                            |                     |
|  29 | Q-TOS-004 |  P  | C (3) | MED014/nomenclature_non_renewed, MED013/nomenclature_non_renewed, MED013/nomenclature_registered |  C (1)   | MED014/nomenclature_non_renewed, MED013/nomenclature_non_renewed, MED013/nomenclature_registered |                     |
|  30 | Q-TOS-005 |  C  | C (3) | MED010/pregnancy x2, MED010/indications                                                          |  C (2)   | MED010/pregnancy, MED010/indications, MED010/warnings                                            |                     |
|  31 | Q-DNK-006 |  C  | C (1) | MED001/indications x2, MED011/patient_information                                                |  C (1)   | MED001/indications x2, MED011/patient_information                                                |                     |
|  32 | Q-CAW-006 |  P  | P (2) | MED002/indications x2, MED002/warnings                                                           |  P (1)   | MED002/warnings, MED002/indications, MED002/pharmacokinetics                                     |                     |
|  33 | Q-DRI-006 |  C  | C (2) | MED019/denomination x2, MED019/contraindications                                                 |  C (2)   | MED019/denomination, MED019/contraindications, MED019/warnings                                   |                     |
|  34 | Q-TOS-006 |  P  | C (2) | MED001/indications, MED001/dosage, MED011/indications                                            |  P (2)   | MED001/indications, MED001/dosage, MED011/indications                                            |                     |
|  35 | Q-MID-006 |  P  | C (3) | MED014/other, MED013/other, MED014/indications                                                   |  C (3)   | MED014/other, MED013/other, MED014/indications                                                   |                     |
|  36 | Q-GMK-006 |  C  | C (3) | MED029/pharmacology x2, MED031/other                                                             |  C (3)   | MED029/pharmacology x2, MED031/other                                                             |                     |
|  37 | Q-CAW-007 |  C  | C (3) | MED030/indications x3                                                                            |  C (2)   | MED030/indications x2, MED037/indications                                                        |                     |
|  38 | Q-DRI-007 |  C  | C (3) | MED009/indications x2, MED009/interactions                                                       |  C (3)   | MED009/indications x2, MED009/interactions                                                       |                     |
|  39 | Q-MID-007 |  I  | C (2) | MED009/nomenclature_registered x2, MED009/indications                                            |  C (2)   | MED009/nomenclature_registered, MED009/pharmacodynamics, MED009/indications                      |                     |
|  40 | Q-TOS-007 |  P  | C (3) | MED001/nomenclature_non_renewed x2, MED001/nomenclature_registered                               |  C (2)   | MED001/nomenclature_non_renewed, MED001/nomenclature_registered, MED022/nomenclature_withdrawn   |                     |
|  41 | Q-DNK-008 |  P  | C (2) | MED001/dosage, MED001/indications x2                                                             |  C (2)   | MED001/dosage, MED001/indications x2                                                             |                     |
|  42 | Q-CAW-008 |  P  | I (2) | MED002/indications x3                                                                            |  I (2)   | MED002/indications x3                                                                            |                     |
|  43 | Q-DRI-008 |  C  | C (3) | MED019/denomination x2, MED019/warnings                                                          |  C (3)   | MED019/denomination, MED019/warnings x2                                                          |                     |
|  44 | Q-TOS-008 |  I  | P (0) | MED025/dosage, MED008/patient_information x2                                                     |  P (0)   | MED025/dosage, MED008/patient_information x2                                                     |                     |
|  45 | Q-MID-008 |  C  | C (2) | MED027/composition, MED027/pharmacodynamics, MED027/indications                                  |  C (1)   | MED027/composition, MED027/pharmacodynamics, MED027/indications                                  |                     |
|  46 | Q-GMK-007 |  C  | C (1) | MED029/pharmacodynamics x3                                                                       |  C (3)   | MED029/pharmacodynamics x3                                                                       |                     |
|  47 | Q-CAW-009 |  C  | C (1) | MED009/indications x3                                                                            |  C (1)   | MED009/indications x3                                                                            |                     |
|  48 | Q-DRI-009 |  C  | C (2) | MED019/indications, MED019/denomination x2                                                       |  C (2)   | MED019/indications, MED019/denomination x2                                                       |                     |
|  49 | Q-MID-009 |  I  | C (3) | MED009/nomenclature_registered x2, MED009/dosage                                                 |  C (1)   | MED009/nomenclature_registered x3                                                                |                     |
|  50 | Q-TOS-009 |  P  | C (2) | MED003/nomenclature_non_renewed, MED012/nomenclature_registered, MED001/nomenclature_non_renewed |  C (3)   | MED006/nomenclature_registered, MED003/nomenclature_non_renewed, MED004/nomenclature_non_renewed |       yes (2)       |

Legend: `C (2)` means correct with 2 valid citations; `P` and `I` are not
correct. Passages are `medicine/section`; `x3` means the same section supplied
all three slots. `Graph-only` marks a top-three passage that is present only in
the graph arm's candidate list.

## Retrieval arms

These metrics need no model and no API key. They are computed from the
committed trace and gold annotations. Both traces return 12 passages per
question. The machine-readable snapshot of every number in this section is
`docs/data/v1-retrieval-arms.json`.

The base trace (`configHash b58bb69d...`, `traceHash f2f9510f...`) was recorded
with the reranker applied. The fusion column reorders the same 12 passages by
their recorded RRF score, so fusion versus rerank is an ordering ablation, not a
reranker-off arm.

| Metric              | Fusion order | Rerank order |   Delta |
| ------------------- | -----------: | -----------: | ------: |
| Recall@1            |       0.1500 |       0.2267 | +0.0767 |
| Recall@5            |       0.4800 |       0.5167 | +0.0367 |
| Recall@10           |       0.6467 |       0.6167 | -0.0300 |
| Precision@5         |       0.1080 |       0.1160 | +0.0080 |
| Precision@10        |       0.0740 |       0.0700 | -0.0040 |
| MRR                 |       0.3269 |       0.4100 | +0.0831 |
| nDCG@10             |       0.3830 |       0.4377 | +0.0547 |
| Candidate recall@20 |       0.7367 |       0.7367 |       0 |
| Candidate recall@50 |       0.8033 |       0.8033 |       0 |

The reranker improves Recall@1 by 7.67 points, Recall@5 by 3.67 points, MRR by
0.0831 and nDCG@10 by 0.0547, and it **lowers Recall@10 by 3.00 points** at
equal depth. Three questions lose a reference from the top 10 (`Q-MID-001`,
`Q-DRI-004`, `Q-DRI-005`) and one gains (`Q-DRI-006`). The teacher's
`64.7% -> 61.7%` is exactly this equal-depth pair. It is a real ranking trade,
not a return-depth artifact.

The candidate list is shared by both orderings. Candidate recall@50 is **80.33%
macro / 78.69% micro** (48 of 61 references; 13 missing), the ceiling for any
ordering of that list. Candidate recall@20 is 73.67%. About one in five
references is still outside the 50 candidates.

The graph trace (`configHash e042d70b...`, `traceHash 3fba5295...`) is the same
fixture with the graph arm on:

| Metric              | Fusion order | Rerank order |   Delta |
| ------------------- | -----------: | -----------: | ------: |
| Recall@1            |       0.2400 |       0.2467 | +0.0067 |
| Recall@5            |       0.4467 |       0.4467 |       0 |
| Recall@10           |       0.5767 |       0.5867 | +0.0100 |
| Precision@5         |       0.1040 |       0.1040 |       0 |
| Precision@10        |       0.0680 |       0.0680 |       0 |
| MRR                 |       0.3939 |       0.3912 | -0.0027 |
| nDCG@10             |       0.4097 |       0.4154 | +0.0057 |
| Candidate recall@20 |       0.6367 |       0.6367 |       0 |
| Candidate recall@50 |       0.8100 |       0.8100 |       0 |

RAG versus GraphRAG, both in rerank order:

| Metric                      |    RAG | GraphRAG |    Delta |
| --------------------------- | -----: | -------: | -------: |
| Recall@1                    | 0.2267 |   0.2467 | +2.00 pp |
| Recall@5                    | 0.5167 |   0.4467 | -7.00 pp |
| Recall@10                   | 0.6167 |   0.5867 | -3.00 pp |
| Precision@5                 | 0.1160 |   0.1040 | -1.20 pp |
| Precision@10                | 0.0700 |   0.0680 | -0.20 pp |
| MRR                         | 0.4100 |   0.3912 |  -0.0188 |
| nDCG@10                     | 0.4377 |   0.4154 |  -0.0223 |
| Candidate recall@50 (macro) | 0.8033 |   0.8100 | +0.67 pp |
| Candidate recall@50 (micro) | 0.7869 |   0.8033 | +1.64 pp |

GraphRAG buys a small rank-1 and candidate-coverage gain and pays for it with
Recall@5 (-7.00 pp), Recall@10 (-3.00 pp), MRR (-0.0188) and nDCG@10 (-0.0223).
That is the retrieval-side explanation for the answer-level loss of two
questions. The graph arm returns candidates on 42/50 questions and supplies 24
graph-only chunks among the 600 top-12 passages (on 11 questions), but only 2 of
150 top-three slots are graph-only. It is a reordering arm in practice, and the
reordering is worse than the hybrid order.

An earlier version of this table reported fusion `Recall@1 0.1300`, MRR `0.3163`
and candidate@50 `78.33%` for a pre-regeneration fixture. The current committed
trace and the CI baseline are the numbers above; the old table is superseded,
not an alternative measurement.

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
- **Fact recall (deterministic diagnostic)** - the exact-phrase matcher counts,
  over all 50 gold annotations, how many `expected_facts` appear in an answer.
  The denominator **191 is derived, not a question or reference count**: it is
  the sum of `len(expected_facts)` over the 50 annotations in
  `gold_annotations.jsonl` (per-question fact counts vary). Fact recall is
  therefore a pooled (micro) count over expected facts — `78/191` for `oracle`,
  for example — while the retrieval metrics above are macro averages over
  questions. The exact-phrase matcher is a diagnostic, not the adjudicated
  score: synonyms and word order produce false negatives (§Generation arms).
- **`total_misses` / `partial_misses` (retrieval-failure counts)** - as computed
  by `packages/benchmark/scripts/retrieval_failures.py` over the committed V1
  trace at candidate@50: a question is a **failure question** if at least one
  gold reference is absent from the fused candidate list at 50.
  `total_misses` is the number of failure questions that lose **every**
  reference (`missing_at_50 == references`), currently **8**;
  `partial_misses` lose **some but not all**, currently **4**. Together they
  are the 12 failure questions, accounting for 13 missing references of 61.
  `total_misses` is a question count, not the 13-reference miss count; the
  fields are `total_misses`, `partial_misses`, `failure_questions`, and
  `missing_references` in `docs/data/retrieval-failures.json`.
- **Correct / partially correct / incorrect** - the C/P/I adjudication rubric
  defined at the top of this document (`C` correct, `P` partly correct, `I`
  wrong). The package's human-review `correct_rate` is a separate field: those
  five runs have 0/50 submitted reviews, so `arms report` prints `N/A`, not 0%.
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

## Retrieval fixture gate

The CI job named **Retrieval fixture gate** (job id `retrieval-gate`) is a
**fixture gate**, not a live-pipeline gate. It replays deterministic scoring
over the committed V1 trace (`retrieval-trace.jsonl`), the committed questions
and gold annotations, and the committed baseline
(`packages/benchmark/runs/retrieval-baseline.json`). It calls no embedder, no
reranker, no database, and no model, so a pass proves the recorded fixture
still scores as recorded — it does not prove the live pipeline reproduces
that ordering today. Re-recording a live trace needs the retrieval services
and is a separate, deliberate step (§Reproduction).

Before comparing averages, the gate hard-fails — as a **dataset identity
mismatch, distinct from a metric regression** — when any of these differ:
`configHash`, `traceHash`, `dataset_hash`, or `annotations_hash`. A
baseline that does not store both dataset hashes also hard-fails. The two
dataset hashes are computed exactly as in `cli/evaluate.ts`:
`dataset_hash = hashQuestions(questions)` and
`annotations_hash = sha256(JSON.stringify(parsed gold annotations))`. They
are **not** raw file-byte SHA-256 values. Both must equal the values in
`dataset.meta.json` (`df9415f8…` and `cbc89482…` at this writing); if the
questions or annotations changed, the gate stops instead of comparing
averages from a different experiment against the tolerance.

**Tolerance: 0.01, and why.** A metric fails the gate only when it drops
more than 0.01 below its baseline average. The value is stored as
`tolerance` in the baseline. Its justification is the measured spread, not
an absolute quality target:

- **Offline replay spread is zero.** On 2026-12-12 the offline evaluation
  was run three times over the committed trace
  (`bun run --cwd packages/benchmark benchmark retrieval evaluate`); the
  metrics output was byte-identical on all three runs (SHA-256
  `945ce016…` each time), so every average moved by 0.0000.
- **Live reranker noise is far below the tolerance.** The TEI reranker is
  non-deterministic at up to `1.6e-4` for byte-identical input; in the
  recorded re-record experiment it reordered 7 of 50 questions while every
  reported metric moved by 0.00 pp ([`RETRIEVAL.md`](./RETRIEVAL.md)
  §Reproducibility; [`RAG_BASELINE.md`](./RAG_BASELINE.md)).
- 0.01 is also the smallest macro step a single hit can make on a
  two-reference question (a per-question recall change of 0.5 over 50
  questions), so the tolerance absorbs replay and reranker noise without
  hiding a one-question regression larger than that step.

No live trace was re-recorded for this change: the local Docker and retrieval
services were off, so no new live-pipeline run is claimed here.

## Why 51.7%, 78.3% and 80.3% are not multiples of 2%

There are **61 gold references** across 50 questions, not 50 and not 100. The
distribution is 40 questions with 1 reference, 9 with 2, and 1 with 3.

The teacher's `78.3%` is the earlier fixture's Candidate@50 macro (`78.33%`);
the current trace is `80.33%`. Both are macro averages of per-question
fractions, not a count over 61.

The published numbers are macro averages of per-question fractions:

- `51.67%` is the **reranked Recall@5**. A 2-reference question with 1 hit
  contributes `0.5`; a 3-reference question with 2 hits contributes `0.6667`.
  The mean of those fractions over 50 questions need not land on a multiple of
  `1/61` or on a whole percent.
- `80.33%` is **Candidate@50**, the same macro average over the fused candidate
  list. It is not `48/61`.

For the micro view:

```text
Candidate@50 micro = 48 / 61 = 78.69%
Missing references = 13 / 61 = 21.31%
```

So `80.33%` macro and `78.69%` micro are two summaries of the same 13 missing
references. The gap between them is the equal-question weighting, not a second
denominator. The earlier fixture published `78.33%` macro / `77.05%` micro with
14 missing; the current trace recovers one. The per-question failure table is
in [`retrieval-failures.md`](./retrieval-failures.md).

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
fix the equal-depth nDCG@10 is `0.3830` fusion vs `0.4377` reranked: the
reranker **improves** nDCG@10. Only the Recall@10 regression is real.

## V2: evidence gold and the current defaults

V2 in this section means the evidence-gold profile, not `chunk-identity-v2`.
The section-aware chunker is measured in a separate index; its record is
[`data/v2/experiments/chunk-identity-v2/README.md`](../packages/benchmark/data/v2/experiments/chunk-identity-v2/README.md).

The first V2 run changed chunking and contextualization at once. The controlled
comparison holds the notes constant:

| arm      | chunks | context prefix     | evidence R@10 | candidate@50 | rerank p50 |
| -------- | -----: | ------------------ | ------------: | -----------: | ---------: |
| V1-model |  7,245 | 7,147 model notes  |        62.67% |       82.33% |   2,125 ms |
| V1-det   |  7,245 | deterministic      |        42.67% |       72.00% |   1,914 ms |
| V2-det   | 20,332 | deterministic      |        51.33% |       72.00% |     941 ms |
| V2-model | 20,332 | 20,328 model notes |        43.00% |       65.33% |     925 ms |

With notes held constant, V2 gains 8.67 pp evidence@10 (paired 95% CI −4.33 to
+21.67) and 8.33 pp evidence@5, ties candidate@50, and roughly halves rerank
latency. Replacing V1's model notes with the deterministic note on the _same_
chunks costs 20.00 pp evidence@10 (CI +10.0 to +31.0), so contextualization is
the dominant lever, not chunking. With model notes V2 reaches 43.00% evidence@10
and 65.33% candidate@50, so the model-note profile stays the open lever.
Exact-id recall is not comparable across chunkings: the 39 V1 labels expand to
208 V2 exact ids (5.3 per label), so a hit on one descendant scores 1/5.3 on
exact recall and 1/1 on the label-group metric.

Per category, V2-det − V1-det on evidence@10: contraindications and warnings
0.17 → 0.50, drug interactions 0.56 → 0.72, general medication knowledge
0.21 → 0.50, medication identification 0.56 → 0.50, dosage 0.57 → 0.43, traps
0.48 → 0.41. Per language: fr 42.8 → 53.9, ar 30.0 → 50.0, en 55.0 → 45.0.
The V2 gold remap was corrected after a total miss: a part that straddled a V1
label boundary failed whole-body containment. The corrected gold added 39
descendants and moved V2 evidence@10 from 42.00 to 51.33; the pre-fix V2
numbers are discarded.

V1 labels one legacy chunk id per reference, so a mirrored or re-chunked copy of
the same passage scores as a miss. V2 keeps the exact ids and adds a second,
narrower ground truth: clusters of chunks whose normalized raw text is
byte-identical to the labelled passage and whose artifact or medicine ids
overlap it. Normalization is NFKC plus whitespace collapse; digits and
punctuation are preserved, and there is no similarity threshold. The clusters
are generated from the index (`bun run retrieval:gold:v2`) and committed with a
manifest; scoring never infers an equivalence.

The V1 trace and the V1 numbers above remain valid for the committed V1 fixture.
A fresh recording under the current defaults differs, because one retrieval
change is now on by default:

| Change                     | Default | Effect on the 50-question set                                                                             |
| -------------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| `RETRIEVAL_DEDUPE`         | `true`  | +2.0 pp evidence R@10, removes the duplicate evidence slot                                                |
| `RETRIEVAL_QUERY_VARIANTS` | `false` | Superseded; see §Arabic query translation. The old −46% MRR predates weighted RRF and does not reproduce. |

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
- **Dense is not free of medicine confusion.** Dense wins this table, but its
  misses are documented case by case in
  [`retrieval-failures.md`](./retrieval-failures.md): `Q-CAW-008` is crowded by
  perindopril chunks at the top while the ibuprofen contraindication chunks are
  absent from the pool (§1, lines 113-135), and `Q-CAW-002` returns
  ACE-inhibitor class representatives instead of the enalapril chunk (§8, lines
  234-246). A top-10 win on this set does not mean dense retrieval is never
  wrong on the medicine.

The committed four-method artifacts are the reports
`report-dense-only-20261130.json`, `report-sparse-only-20261130.json`,
`report-control-postfix-20261129.json`, and `report-graph-baseline-20261129.json`.
Their traces (`dense-only-20261130.jsonl`, `sparse-only-20261130.jsonl`,
`control-postfix-20261129.jsonl`, `graph-baseline-20261129.jsonl`) were
gitignored; each report records the trace path, trace hash and configuration hash
it scored. `.gitignore` now carries exact-path exceptions for every trace
referenced by a committed `report-*.json` (§Inventory), so a present trace
shows as untracked-ready — an exception alone does not commit it. Of the 36
referenced trace paths, 25 exist locally and 11 are absent locally
(`both.jsonl`, `control.jsonl`, `control-postfix-20261129.jsonl`,
`dedupe.jsonl`, `dense-only-20261130.jsonl`, `graph-baseline-20261129.jsonl`,
`graph-control.jsonl`, `graph-dedupe.jsonl`, `sparse-only-20261130.jsonl`, and
`variants.jsonl` under `data/v2/experiments/`, plus
`data/v2/retrieval-trace.jsonl`); the exceptions for the absent paths are
still recorded so a regenerated copy is committable without another
`.gitignore` change. The depth, reserved-slot and expansion cells below are exploratory
and their traces are local-only too; their numbers and reproduction commands are
still in this document. Only the report data is therefore reproducible from a
fresh checkout: regenerate a trace with the commands above, then compare its
hash with the trace hash and configuration hash recorded in the report before
re-scoring it. There is no committed ranked list to re-score directly.

`v2/experiments/graph-baseline-20261129.jsonl` was byte-identical (SHA-256
`3fba52954672c05c52e39a8524845cfad94b12cb8943a0b34483cae1d53b8e70`) to the
canonical `v1/retrieval-trace-graph.jsonl` for that recorded run. Both traces
are regenerable and are not committed; the reports, fate and fusion-sweep
artifacts beside them are, and they carry the trace hash that identifies the
recorded run. Do not overwrite either report without re-recording its trace.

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

### Arabic query translation (2026-12-06)

The corpus has no Arabic chunk, so an Arabic question is a cross-lingual dense
query and the BM25 arm has no matching token. The built-in glossary expansion
(`RETRIEVAL_QUERY_VARIANTS=true`) maps domain terms to Latin ones but does not
translate the question. A controlled 10-question experiment compared the Arabic
query, hand translations into French and English, and a combined RRF of all
three lists. Same V1 index, model notes, BGE-M3, reranker, `k=60`, dedupe on,
graph off, `hnswEfSearch=100`.

| arm     | cand@20 | cand@50 |   R@1 |   R@5 |  R@10 |   MRR | nDCG@10 |
| ------- | ------: | ------: | ----: | ----: | ----: | ----: | ------: |
| A-ar    |   60.0% |   60.0% | 20.0% | 50.0% | 50.0% | 0.325 |   0.369 |
| B-fr    |   60.0% |   90.0% | 40.0% | 60.0% | 70.0% | 0.481 |   0.533 |
| B-en    |   80.0% |   80.0% | 50.0% | 70.0% | 70.0% | 0.570 |   0.602 |
| D-equal |   80.0% |   90.0% | 40.0% | 60.0% | 70.0% | 0.498 |   0.546 |

The French translation raises evidence R@10 from 50% to 70% and candidate@50
from 60% to 90%. English reaches the same R@10 with a higher MRR (0.570). The
combined arm matches the best top-10 result, raises candidate@20 to 80%, and
recovers `Q-CAW-008` (ibuprofen contraindications) and `Q-TOS-008` (the 2 g
paracetamol trap), both of which the Arabic query misses at candidate@50. It
does not fix two rerank failures that remain with every translated query:
`Q-MID-008` (EXFORGE active substances) and `Q-GMK-007` (ACE-inhibitor
mechanism) have the candidate but not in the top 10. `Q-TOS-009` still misses
the candidate in every arm; it is the out-of-scope Pharm'Net question.

Down-weighting the translated lists to 0.5 leaves the top-10 metrics unchanged
and loses candidate@20 (80 → 60), so the equal-weight cell is the recorded
configuration. With n = 10 every cell is one or two questions; the table is
directional, not a population estimate. The translation is one translator's
output, checked for drug names, brands, doses, and negation but not
back-translated. Full record, per-category table, per-question failures, and
reproduction commands:
[`data/v2/experiments/arabic-multilingual/README.md`](../packages/benchmark/data/v2/experiments/arabic-multilingual/README.md).

The same 10 Arabic rows measured with the built-in glossary expansion on give
candidate@50 70% and MRR 0.192, against 60% and 0.325 with it off. The expansion
adds one candidate but dilutes the ranking; the old "MRR −46% when off" row
above described the pre-weighted-RRF implementation and is superseded. The
default stays off, and query translation is the measured Arabic lever.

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

The recorded traces and the committed reports are unchanged; the corrected
reports are in `packages/benchmark/data/v2/experiments/corrected/`. The bug lived in the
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
a different heading style. A broader count over heading lines of any level is
1,490 of 7,245 (20.6%).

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
an in-place edit. It is now measured in the separate `chunk-identity-v2`
experiment summarized in §V2: evidence gold and the current defaults; V1 stays
the live index and V2 stays a candidate profile.

### Reproducing the V2 fate split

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

Impact on the committed baseline (config `b58bb69d...`, trace `f2f9510f...`):

| Arm                    | Old (buggy) nDCG@10 | Corrected nDCG@10 |
| ---------------------- | ------------------: | ----------------: |
| Fusion order (same 12) |              0.6584 |            0.3830 |
| Rerank order (same 12) |              0.6262 |            0.4377 |

The old fusion-12 value is the one that explains the reported `nDCG@10` drop:
`0.6584 -> 0.6262`. The corrected values reverse the sign. An earlier version of
this table also published a 50-candidate diagnostic row (`0.5213 -> 0.3209`);
it mixed a deeper fusion list with the 12-passage arms, so it is not comparable
and no longer appears here.

This is a metric correction, not a retrieval change. The old numbers were too
high; the corrected baseline is the one the CI retrieval fixture gate now enforces. The baseline
was regenerated on `2026-12-03T19:58:49.020Z`; the copy committed today was
re-recorded offline on 2026-12-12 with identical averages and with
`dataset_hash`, `annotations_hash`, and `tolerance` added (§Retrieval fixture gate).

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

The retrieval trace is committed, so the retrieval fixture gate needs no Postgres, no
TEI, and no Groq key. To regenerate the trace itself, start the retrieval
services and run:

```bash
bun run retrieval:trace:benchmark
```

That worker writes `packages/benchmark/data/v1/retrieval-trace.jsonl`. It is a
live pipeline run, and that trace is the committed CI retrieval fixture-gate fixture, so a
pipeline change that alters it must re-baseline in the same pull request.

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
hybrid trace and report a graph number measured without a graph. Record it with
`bun run retrieval:trace:benchmark` and `RETRIEVAL_GRAPH_ENABLED=true`; the trace
is not committed. The v2 graph traces
(`packages/benchmark/data/v2/experiments/graph-*.jsonl`, local-only like every
other experiment trace) score the retrieval arm; they are not a generation
fixture by default.

The defaults stay on the committed V1 fixtures. To run the generation arms
against another index, record its traces and point `BENCHMARK_TRACE` and
`BENCHMARK_GRAPH_TRACE` at them. The variables are resolved again by
`rag run`/`rag resume`, `evaluate run`, `summary` and `arms report`, so keep them
set for the whole run:

```bash
BENCHMARK_TRACE=packages/benchmark/data/v2/experiments/trace-v2-model.jsonl \
BENCHMARK_GRAPH_TRACE=packages/benchmark/data/v2/experiments/graph-v2-model.jsonl \
  bun run --cwd packages/benchmark benchmark rag-graph run
```

A resumed RAG run refuses a different retrieval config hash, so a v2 run cannot
silently continue a v1 one.

## Relation extraction audit: 30 sampled relations

Extracted relations are candidates, not published graph facts. This audit asks
whether the candidates are fit to approve. The frame is 2,330 text-derived
relations in
`tooling/cleaning-lab/output/relationships/relationship-candidates.jsonl`
(excluding `structured_row`). The sample is stratified by relation kind with a
minimum of 2 per kind and D'Hondt extras over the remaining slots; seed
`20261206`. The 30 rows below are the drawn sample; the machine-readable sample,
verdicts and notes are committed in `docs/data/v1-relation-audit.json`. The
passage shown is the exact excerpt the review judged, including the extractor's
own leading/trailing `…` when it quoted a window of a longer source.

Judging rules:

- **Extraction** is correct when the quoted passage semantically supports the
  stated relation with its meaning intact. Mentioning both endpoints is not
  enough.
- **Linking** is correct when every entity endpoint is confidently resolved to
  the right concept. Literal value endpoints (strength, ATC code, product
  characteristic) are exempt from resolution.
- A **confidently wrong link** is an endpoint resolved with `confident` status
  to a concept the passage does not support. An abstention (ambiguous or
  unresolved) is counted separately and is not a link error.

|   # | Relation                                | Endpoints                                                                                                                                                                                           | Source passage                                                                                                                                                                                             | Extraction |     Linking      |
| --: | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------: | :--------------: |
|   1 | `product_targets_population`            | AMOXICILLINE ACIDE CLAVULANIQUE ARROW → enfant                                                                                                                                                      | …excessive d'AMOXICILLINE ACIDE CLAVULANIQUE ARROW par votre enfant peut entraîner des maux de ventre (nausées, vomissements ou diarrhée) ou des convulsions. Parlez-en au médecin de votre enfant le plu… |     no     |    abstained     |
|   2 | `product_targets_population`            | INDAPAMIDE BIOGARAN → adolescents                                                                                                                                                                   | …acité de INDAPAMIDE BIOGARAN 1,5 mg chez les enfants et les adolescents n'ont pas été établies. Aucune donnée n'est disponible.                                                                           |     no     |    abstained     |
|   3 | `product_targets_population`            | RAMIPRIL ALMUS → insuffisants hépatiques                                                                                                                                                            | Chez les patients insuffisants hépatiques, le traitement par RAMIPRIL ALMUS sera mis en route sous étroite surveillance médicale et la dose quotidienne maximale sera de 2,5 mg de RAMIPRIL ALMUS.         |     no     |    abstained     |
|   4 | `product_targets_population`            | CEFTRIAXONE ARROW → enfant                                                                                                                                                                          | …s le traitement des infections suivantes chez l'adulte et l'enfant, y compris le nouveau-né à terme (à partir de la naissance) :                                                                          |    yes     |    abstained     |
|   5 | `product_targets_population`            | metronidazole → Child                                                                                                                                                                               | …not recommended in patients with severe hepatic impairment (Child-Pugh C) [see Clinical Pharmacology (12.3)].                                                                                             |     no     |    abstained     |
|   6 | `product_has_adverse_effect`            | metronidazole → hepatotoxicity                                                                                                                                                                      | …e of pelvic pressure. Hepatic: Cases of severe irreversible hepatotoxicity/acute liver failure, including cases with fatal outcomes with very rapid onset after initiation of systemic use of metronidaz… |    yes     |    abstained     |
|   7 | `product_has_adverse_effect`            | amlodipine → hypotension                                                                                                                                                                            | …nopharyngite, grippe, hypersensibilité, céphalées, syncope, hypotension orthostatique, oedèmes, oedèmes avec signe positif du godet, oedème facial, oedèmes périphériques, fatigue, bouffées vasomotrice… |     no     |    abstained     |
|   8 | `product_has_adverse_effect`            | TRAMADOL ALMUS 50 mg, gélule → Sensations anormales (par exemple démangeaisons, picotements, engourdissement), tremblement, crises d'épilepsie, contractions musculaires, mouvements non coordo     | …nts cardiaques, - Augmentation de la pression artérielle, - Sensations anormales (par exemple démangeaisons, picotements, engourdissement), tremblement, crises d'épilepsie, contractions musculaires, m… |     no     | confident, wrong |
|   9 | `product_has_adverse_effect`            | RAMIPRIL ALMUS → Eruption cutanée avec zone surélevée ou non                                                                                                                                        | …tinales, diarrhée, indigestion, nausées ou vomissements ; - Eruption cutanée avec zone surélevée ou non ; - Douleurs dans la poitrine ; - Crampes ou douleurs musculaires ; - Examens sanguins montrant … |    yes     |    abstained     |
|  10 | `product_contraindicated_for_condition` | ENALAPRIL ACCORD → Deuxième et troisième trimestres de la grossesse (voir rubriques 4.4 et 4.6)                                                                                                     | …ur par un IEC. - Angio-œdème héréditaire ou idiopathique. - Deuxième et troisième trimestres de la grossesse (voir rubriques 4.4 et 4.6). - L'association de ENALAPRIL ACCORD à des médicaments contenan… |    yes     |    abstained     |
|  11 | `product_contraindicated_for_condition` | RAMIPRIL ALMUS → insuffisance rénale                                                                                                                                                                | … médecin devra l'évaluer ; - Si vous avez du diabète ou une insuffisance rénale et que vous êtes traité(e) par un médicament contenant de l'aliskiren pour diminuer votre pression artérielle.            |     no     |    abstained     |
|  12 | `product_contraindicated_for_condition` | TRAMADOL ARROW 50 mg, comprimé → comme traitement de substitution dans le cadre du sevrage d'une toxicomanie                                                                                        | … le traitement (voir « Avertissements et précautions ») ; - comme traitement de substitution dans le cadre du sevrage d'une toxicomanie.                                                                  |    yes     |     correct      |
|  13 | `product_indicated_for_condition`       | CIPROFLOXACINE ARROW → o orchi-épididymites, y compris les infections dues à des souches de Neisseria gonorrhoeae sensibles                                                                         | …s dues à des souches de Neisseria gonorrhoeae sensibles ; - o orchi-épididymites, y compris les infections dues à des souches de Neisseria gonorrhoeae sensibles ; - o infections gynécologiques hautes … |    yes     |    abstained     |
|  14 | `product_indicated_for_condition`       | ACIDE ACETYLSALICYLIQUE BIOGARAN → Prévention secondaire des accidents ischémiques transitoires (AIT) et des accidents vasculaires cérébraux (AVC), à condition que des hémorragies intracérébrales | …). - Angioplastie coronaire, en dehors de la phase aiguë. - Prévention secondaire des accidents ischémiques transitoires (AIT) et des accidents vasculaires cérébraux (AVC), à condition que des hémorra… |     no     |    abstained     |
|  15 | `product_has_strength`                  | NEBIVOLOL ARROW LAB → 25 mg                                                                                                                                                                         | …lors de l'association de NEBIVOLOL ARROW LAB avec 12,5 mg à 25 mg d'hydrochlorothiazide.                                                                                                                  |     no     |     correct      |
|  16 | `product_has_strength`                  | Diclofenac → 25 mg                                                                                                                                                                                  | …............................................................25 mg Pour un comprimé. - Biofenac® 50mg : Diclofenac de sodium.................................................................50mg Pour un… |     no     |    abstained     |
|  17 | `product_has_route`                     | gentamicine → intraveineuse                                                                                                                                                                         | … sont plus adaptées aux fortes doses à administrer par voie intraveineuse (dosage 160 mg).                                                                                                                |    yes     |    abstained     |
|  18 | `product_has_route`                     | AMOXICILLINE ACIDE CLAVULANIQUE ALMUS → administration orale                                                                                                                                        | AMOXICILLINE ACIDE CLAVULANIQUE ALMUS est destiné à une administration orale.                                                                                                                              |    yes     |    abstained     |
|  19 | `product_has_overdose_effect`           | diclofénac → transfert immédiat en milieu hospitalier spécialisé                                                                                                                                    | …une atteinte hépatique sont possibles. Conduite à tenir : - transfert immédiat en milieu hospitalier spécialisé ; - évacuation rapide du produit ingéré. La prise en charge de l'intoxication aiguë par … |     no     |    abstained     |
|  20 | `product_has_overdose_effect`           | diclofénac → troubles de la fonction hépatique                                                                                                                                                      | … ulcère gastro- duodénal, hémorragie gastro-intestinale ; - troubles de la fonction hépatique ; - oligurie. En cas d'intoxication importante, une insuffisance rénale aiguë et une atteinte hépatique so… |    yes     |    abstained     |
|  21 | `product_has_dose_form`                 | ACIDE ACETYLSALICYLIQUE BIOGARAN → comprimé                                                                                                                                                         | ACIDE ACETYLSALICYLIQUE BIOGARAN 100 mg, comprimé gastrorésistant                                                                                                                                          |    yes     |    abstained     |
|  22 | `product_has_dose_form`                 | CARDENSIEL → comprimé pelliculé sécable                                                                                                                                                             | CARDENSIEL 2,5 mg, comprimé pelliculé sécable                                                                                                                                                              |    yes     |    abstained     |
|  23 | `product_has_substance`                 | Amlodipine → valsartan                                                                                                                                                                              | Principes actifs : Amlodipine, valsartan.                                                                                                                                                                  |     no     |    abstained     |
|  24 | `product_has_substance`                 | Diclofénac → diclofénac sodique                                                                                                                                                                     | …........................... 1,16 g Quantité correspondant à diclofénac sodique ..................................................................1,00 g Pour 100 g de gel.                                |     no     |    abstained     |
|  25 | `product_has_excipient`                 | INDAPAMIDE BIOGARAN 2,5 mg, comprimé pelliculé → c'est-à-dire qu'il est essentiellement « sans sodium ».                                                                                            | …lé contient moins de 1 mmol (23 mg) de sodium par comprimé, c'est-à-dire qu'il est essentiellement « sans sodium ».                                                                                       |     no     | confident, wrong |
|  26 | `product_has_excipient`                 | LOSARTAN ACCORD → 216mEq).                                                                                                                                                                          | …nt du potassium dont la quantité est la suivante: 8,4 mg (0,216mEq).                                                                                                                                      |     no     |    abstained     |
|  27 | `product_has_atc_class`                 | amlodipine → C09DB01                                                                                                                                                                                | …s de l'angiotensine II et inhibiteurs calciques, code ATC : C09DB01 MIBRAVAL associe deux antihypertenseurs dotés de mécanismes complémentaires pour contrôler la pression artérielle chez les patients … |     no     |    abstained     |
|  28 | `product_has_atc_class`                 | amlodipine → C09DB01                                                                                                                                                                                | Code ATC :C09DB01 Mécanisme d'action Exforge associe deux principes actifs antihypertenseurs dont les mécanismes d'action se complètent pour contrôler la tension artérielle des patients hypertendus : …  |     no     |    abstained     |
|  29 | `product_has_product_characteristic`    | METRONIDAZOLE → COLOR: white SHAPE: OVAL SCORE: No score SIZE: 18 mm IMPRINT: U                                                                                                                     | NDC: 70518-2305-5 COLOR: white SHAPE: OVAL SCORE: No score SIZE: 18 mm IMPRINT: U;227 PACKAGING: 14 in 1 BOTTLE, PLASTIC PACKAGING: 4 in 1 BOTTLE, PLASTIC PACKAGING: 4 in 1 BOX PACKAGING: 1 in 1 POUCH…  |    yes     |    abstained     |
|  30 | `product_has_product_characteristic`    | metronidazole → size 3) containing tetracycline hydrochloride, 125 mg                                                                                                                               | …te potassium, 140 mg metronidazole, 125 mg smaller capsule (size 3) containing tetracycline hydrochloride, 125 mg                                                                                         |     no     |    abstained     |

| Outcome                             | Count |  Rate |
| ----------------------------------- | ----: | ----: |
| Extraction correct                  | 12/30 | 40.0% |
| Linking correct                     |  2/30 |  6.7% |
| Confidently wrong link              |  2/30 |  6.7% |
| Link abstained                      | 26/30 | 86.7% |
| Extraction and linking both correct |  1/30 |  3.3% |

The 18 extraction failures cluster into five shapes:

- **Population semantics (4).** Overdose advice (`AMOXICILLINE/CLAVULANIQUE
  ARROW -> enfant`), "safety not established" (`INDAPAMIDE BIOGARAN ->
  adolescents`), a dose adjustment under supervision (`RAMIPRIL ALMUS ->
  insuffisants hepatiques`), and `Child-Pugh C` read as paediatric
  (`metronidazole -> Child`).
- **Combination products attributed to one component (4).** `amlodipine ->
  hypotension`, `amlodipine -> C09DB01` twice, and `Amlodipine -> valsartan`.
- **Non-relation text (4).** A management instruction as an overdose effect, a
  sodium-content statement as an excipient, a potassium value as an excipient,
  and a run-on symptom list as one adverse effect.
- **Wrong subject or truncated object (4).** A tetracycline mini-capsule
  attributed to metronidazole, `Diclofenac -> 25 mg` from a Biofenac label, a
  circular `Diclofénac -> diclofénac sodique`, and a secondary-prevention
  indication that drops the intracerebral-haemorrhage exclusion.
- **Single-row attribution errors (2).** `RAMIPRIL ALMUS -> insuffisance
  rénale` overgeneralised from renal-artery stenosis and the aliskiren
  combination, and `NEBIVOLOL ARROW LAB -> 25 mg` where 25 mg is the
  hydrochlorothiazide component.

Linking is the larger bottleneck. The linker abstains on 26/30 rows, mostly
because brand mentions are ambiguous. Two endpoints are confidently wrong: the
sodium statement and the merged symptom list. The second of the two "correct"
links (`NEBIVOLOL ARROW LAB -> 25 mg`) resolves its endpoints cleanly but
attaches the hydrochlorothiazide strength to nebivolol, so it is an extraction
error, not a usable relation. Only one relation is both extracted correctly and
fully linked (`TRAMADOL ARROW -> substitution in opiate withdrawal`), so 1/30
(3.3%) is end-to-end usable.

This is a 30-row audit, not a precision estimate of the 2,330-relation frame,
and it has one reviewer. It does support one conclusion: the extracted
candidate graph is not ready to publish. The published graph remains the
register-derived projection; extracted candidates stay approval-gated.

## Reasoning scenarios and the server-side conclusion gate

Scoring is enabled as of 2026-12-07; the owner-approval precondition was removed.
The scorer is `packages/api/src/workers/retrieval/score-reasoning-scenarios.ts`,
run as `bun run reasoning:scenarios:score`. It executes each scenario's declared
surface directly against the read-only graph adapters and writes only an optional
JSON report.

The 2026-12-07 run
(`tooling/rules/eval/reasoning-scenarios/results/score-2026-12-07.json`) was a
**provisional** result, not a baseline: it scored 11/12 scenarios and observed
12/13 labels against the local `6225e7e1...` / `e706aedc...` artifact (2,781
nodes / 14,438 edges, no document nodes), not the then-pinned `ea87ae00...` /
`37020c85...` artifact, and the report records `identityMatchesPin: false`.
RS-06 failed because the structural `unknown-edge-type` rejection emitted only
`excluded_unpublished`; the missing `disallowed_relationship` mapping is now
implemented. RS-09 still produces `disallowed_relationship` for the
shared-provenance-hub case.

The 2026-12-09 run
(`tooling/rules/eval/reasoning-scenarios/results/score-2026-12-09.json`)
supersedes it: **12/12 scenarios and 13/13 labels** (scores 1.0) against the
pinned `d13453fd…` / `42a2dd6b…` artifact (`identityMatchesPin: true`,
`provisional: false`). RS-06 now emits both `excluded_unpublished` and
`disallowed_relationship`.

Two narrower caveats from the same run:

- RS-02 found a valid two-hop path in the first page of 50 paths. The page was
  truncated because MED001 has additional products; the selected path is valid,
  but the read did not claim completeness.
- RS-12 rejected the out-of-bundle citation and returned
  `fallbackReason: invalid_citation`, but the deterministic fallback kept the
  verified bundle verdict `supported` rather than `evidence_only` or
  `insufficient_evidence`. The invalid citation was still rejected, and the
  scenario's declared fallback surface matched.

The per-scenario result is below. "Observed" is the label the scorer read from
the declared surface, not a fact-check result.

| Scenario | Expected label (surface)                           | Observed 2026-12-09                                |
| -------- | -------------------------------------------------- | -------------------------------------------------- |
| RS-01    | `supported` (verdict)                              | `supported`                                        |
| RS-02    | `supported` (verdict)                              | `supported` (truncated path page)                  |
| RS-03    | `not_recorded` (verdict)                           | `not_recorded` (build absence, not real absence)   |
| RS-04    | `ambiguous_entity` (adapter_result)                | `ambiguous_entity`                                 |
| RS-05    | `conflict` (verdict)                               | `conflict` (synthetic claims over real artifact)   |
| RS-06    | `excluded_unpublished` / `disallowed_relationship` | both labels observed                               |
| RS-07    | `multi_membership` (adapter_result)                | `multi_membership` (6 candidates, MED013 + MED014) |
| RS-08    | `ambiguous_entity` (adapter_result)                | `ambiguous_entity` (2 exact candidates)            |
| RS-09    | `disallowed_relationship` (verdict)                | `disallowed_relationship`                          |
| RS-10    | `unsupported_depth` (verdict)                      | `unsupported_depth`                                |
| RS-11    | `supported_truncated` (adapter_result)             | `supported_truncated` (10 of 307 paths)            |
| RS-12    | `invalid_citation` (fallback_reason)               | `invalid_citation` (fallback kept `supported`)     |

The separate pinned-artifact verification remains a graph-data check, not a
score: 12 scenarios, 48 verified facts, 486 verified properties, 220 explicit
comparisons, 9 skipped non-graph assertions, 0 failures at the pinned
`d13453fd...` / `42a2dd6b...` identity (3,187 nodes / 14,869 edges).
`bun run retrieval:fetch:graph` materializes that artifact after validating both
identities, and `bun run reasoning:scenarios:verify` passes against it. The
2026-12-05 `ea87ae00...` / `37020c85...` probe and the local `851718...`
rebuild are historical; they are not the current artifact. See
[`reasoning-evaluation.md`](./reasoning-evaluation.md) and
`tooling/rules/TEST-RESULTS.md` (CHK-138, CHK-139, CHK-140).

**Server-side rejected conclusions on the 50 questions: 0 exercised / not
applicable.** The benchmark generation path calls the model directly and
evaluates the answers afterwards; it does not import or run the application's
conclusion gate (`packages/modules/src/retrieval/reasoning/output.ts`,
`packages/api/src/adapters/reasoning/graph-bundle.ts`). The gate exists in the
app, but these 50 answers never passed through it, so there is no rejection
count to report. A zero here would mean "no gate was exercised", not "no
conclusion was rejected".

## Inventory: every benchmark and evaluation in the repository

This document is the published record of the 50-question benchmark, but it is not
the only evaluation in the tree. The table below lists each one, the data version
it scores, and where its numbers live. Three different things are called "V2" and
they are not interchangeable: the **evidence-gold profile**
(`gold_evidence.jsonl`, clusters over the V1 index), the **`chunk-identity-v2`
chunking** (a separate 20,332-chunk index), and the **v2 experiments folder**
(reports under `packages/benchmark/data/v2/experiments/`). `graph-evidence-v1` is
a fourth, additive text profile, not an index.

| Benchmark or eval                  | Data version                                                                                                                                                                           | What it measures                                                                                                                                                   | Committed record                                                                                                                                                                                                                     | Reproduce                                                                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 50-question retrieval fixture gate | V1: `data/v1/questions.jsonl`, `gold_annotations.jsonl`, `retrieval-trace.jsonl` (7,245-chunk index)                                                                                   | recall@k, precision@k, MRR, nDCG@10, candidate recall@20/@50 on the recorded trace; dataset-identity hard fail on `dataset_hash`/`annotations_hash` mismatch       | §Retrieval arms; §Retrieval fixture gate; `docs/data/v1-retrieval-arms.json`, `docs/data/retrieval-comparison.json`; baseline `packages/benchmark/runs/retrieval-baseline.json` (re-recorded offline 2026-12-12, averages unchanged) | `bun run --cwd packages/benchmark benchmark retrieval evaluate` (fixture gate) and `... retrieval compare`; regenerate the trace with `bun run retrieval:trace:benchmark` (needs services) |
| Five generation arms               | V1 questions + the recorded 12-passage traces                                                                                                                                          | C/P/I answer correctness plus deterministic fact, behaviour and grounding diagnostics                                                                              | §Generation arms; `docs/data/v1-answer-adjudication.json`; `packages/benchmark/runs/arms-report.md` and `PROVISIONAL_BASELINES.md` (run directories are gitignored)                                                                  | `benchmark raw\|oracle\|rag\|rag-rerank\|rag-graph run`, then `arms report` (needs `GROQ_API_KEY`)                                                                                         |
| Relation extraction audit          | V1 candidate relations (2,330 text-derived, excluding 63,276 `structured_row` rows)                                                                                                    | extraction and linking correctness of 30 stratified-sampled relations                                                                                              | `docs/data/v1-relation-audit.json`; §Relation extraction audit                                                                                                                                                                       | no script reproduces the draw; the frame, seed `20261206` and D'Hondt allocation are recorded in the JSON                                                                                  |
| HNSW audit                         | `pharmeazor_v2` index (20,332 chunks) with the V1 50 questions and 61 gold references                                                                                                  | exact-list agreement, gold recall at 50 and latency across `hnsw.ef_search` 40/100/200, `iterative_scan` off/`strict_order`                                        | not committed: `packages/benchmark/runs/hnsw-audit-v2/{audit,exact}.json` are gitignored; the measured values are below                                                                                                              | `POSTGRES_DB=pharmeazor_v2 bun packages/benchmark/scripts/hnsw-audit.ts --out ...` (needs Postgres and the embedding server)                                                               |
| Name resolution                    | `kg-v1` artifact `d13453fd…`/`42a2dd6b…`; `names.jsonl` (51 cases) + `equivalence.json` (12 groups)                                                                                    | verdict, top-1, recall@3, precision@3, exact set, silent/false resolutions, ambiguity/typo/conflict flag rates, equivalence P/R/F1, against an exact-fold baseline | `tooling/rules/eval/names/results/names-2026-12-10.{json,md}`; `docs/name-resolution-evaluation.md`                                                                                                                                  | `bun run names:verify` then `bun run names:measure -- --assert`                                                                                                                            |
| Reasoning scenarios                | pinned `kg-v1` artifact `d13453fd…`/`42a2dd6b…`; 12 scenarios, protocol `reasoning-scenarios-v2`                                                                                       | expected verdict/label surfaces for resolution, traversal, verdict and explanation cases                                                                           | `tooling/rules/eval/reasoning-scenarios/results/score-2026-12-09.json`; `docs/reasoning-evaluation.md`; §Reasoning scenarios                                                                                                         | `bun run reasoning:scenarios:verify` and `bun run reasoning:scenarios:score`                                                                                                               |
| Multi-hop chains                   | same pinned artifact; 7 chains in `chains.jsonl`                                                                                                                                       | exact set closure, micro P/R/F1, depth correctness, truncation                                                                                                     | `tooling/rules/eval/reasoning-chains/results/chains-2026-12-09.{json,md}`; `docs/reasoning-evaluation.md` §12                                                                                                                        | `bun run reasoning:chains:verify` and `bun run reasoning:chains:measure`                                                                                                                   |
| Graph-extraction scaffold          | `kg-gold-v1` scaffold, no labels                                                                                                                                                       | entity-mention, relationship and entity-link precision/recall/F1 once annotated                                                                                    | `tooling/cleaning-lab/eval/graph-gold/manifest.json` (`awaiting_manual_annotation`); `docs/archive/GRAPH_EVALUATION.md`                                                                                                              | `bun run retrieval:graph:evaluate -- --dry-run`; no score exists                                                                                                                           |
| Agent trajectory evals             | `apps/harness/evals` (10 base evals + 3 agent-scripts at HEAD)                                                                                                                         | routing, grounding, the four-part format, abstention, dose arithmetic, injection-as-data, through the real agent with stubbed tools                                | `docs/AGENT-EVALS.md`; partial result 2026-12-10: the 2 stub-free evals passed (`out-of-scope-refusal` 3/3 repeats); the 8 stub-based evals need a caller granted `allowToolStubs`                                                   | `cd apps/harness && bun run eval` or `bun run eval:pass3`                                                                                                                                  |
| Extraction, 20 notices             | committed `notice-sample.json` (80 gold sections over 20 BDPM notices)                                                                                                                 | section-extraction precision/recall/F1 with a 50%-coverage boundary rule, per section and micro/macro                                                              | `docs/extraction-evaluation.md`; `docs/data/extraction-evaluation.json`: micro P 0.9873 / R 0.9750 / F1 0.9811 (AI-assisted labels, pharmacist review pending)                                                                       | `python tooling/cleaning-lab/eval/extraction/build_notice_sample.py --check`; `cd tooling/collection-lab && python main.py extract-eval --score`                                           |
| Lexical RAG baseline               | 20-question selection (15 in-corpus, 5 out-of-corpus); 7,245-chunk V1 artifact                                                                                                         | BM25 recall@k, MRR@10, nDCG@10, hit rate and zero-hit questions for raw vs contextual chunks; out-of-corpus leakage                                                | `tooling/cleaning-lab/eval/results/rag_baseline_baseline.{json,md}`; `docs/RAG_BASELINE.md`                                                                                                                                          | `bun run --cwd tooling/cleaning-lab eval`                                                                                                                                                  |
| V2 evidence gold                   | evidence-cluster profile over the V1 index (`gold_evidence.jsonl`: 61 clusters, 39 unique exact ids, 7 mirrored chunks)                                                                | exact-id vs byte-identical evidence-cluster recall, MRR, nDCG@10, candidate@50                                                                                     | `packages/benchmark/data/v2/manifest.json`, `report-baseline.json`, `report-candidate.json`; §V2 below                                                                                                                               | `bun run retrieval:gold:v2`, then `bun run retrieval:report:v2 -- --trace … --out …`                                                                                                       |
| V2 chunk labels                    | `chunk-identity-v2` index (20,332 chunks): 39 V1 labels mapped to 208 exact-id occurrences (132 unique ids), 61 clusters, 209 evidence memberships                                     | evidence recall where a hit on any V2 descendant counts once; exact-id recall is not comparable with V1                                                            | `packages/benchmark/data/v2/gold_evidence-v2labels.jsonl` + manifest; `gold-v2-chunk-map.jsonl`; `experiments/chunk-identity-v2/README.md` and its reports                                                                           | `bun run retrieval:gold:v1:snapshot`, `bun run retrieval:gold:v2:remap`, then `retrieval:report:v2` with `--gold`/`--baseline-gold`                                                        |
| `graph-evidence-v1` chunking       | graph text profile over the clean Markdown (recorded dry run on the 2026-11-27 snapshot)                                                                                               | section-pure text units, exact UTF-16 spans, overlap and diagnostic counts; no retrieval score                                                                     | `docs/archive/GRAPH_CHUNKING_PROFILE.md`; code in `packages/modules/src/retrieval/graph-chunk.ts`                                                                                                                                    | `bun run retrieval:graph:export -- --dry-run` (writes nothing)                                                                                                                             |
| Four-method comparison             | V1 index, 50 questions                                                                                                                                                                 | evidence R@10/MRR/nDCG@10, candidate@pool and latency for dense-only, sparse-only, RAG and RAG-graph                                                               | reports `report-dense-only-20261130.json`, `report-sparse-only-20261130.json`, `report-control-postfix-20261129.json`, `report-graph-baseline-20261129.json`; §Dense, sparse, RAG and RAG-graph                                      | commands in that section (fusion weights select the arm)                                                                                                                                   |
| Fusion, depth and expansion cells  | V1 index, 50 questions                                                                                                                                                                 | evidence R@10/MRR, candidate@pool and paired bootstrap intervals for depth, reserved graph slots and query variants                                                | reports under `packages/benchmark/data/v2/experiments/` (`report-dedupe.json`, `report-graph-baseline-20261129.json`, `fate-*.json`, `fusion-sweep-graph-baseline.json`; traces are gitignored)                                      | §Fusion, depth and expansion cells; §Reproducing the V2 fate split                                                                                                                         |
| Arabic query translation           | V1 index, the 10 Arabic questions                                                                                                                                                      | candidate@20/@50, R@1/5/10, MRR, nDCG@10 for Arabic vs translated vs combined query lists                                                                          | `packages/benchmark/data/v2/experiments/arabic-multilingual/` (`README.md`, `report-*.json`, `metrics.json`; traces are gitignored)                                                                                                  | commands in that README and §Arabic query translation                                                                                                                                      |
| V1 strata (ungated, 12)            | `packages/benchmark/data/v1/strata.jsonl`: 3 identifier-lookup, 3 out-of-corpus abstention, 2 register rupture-equivalents, 2 ANSM-level interactions, 2 multi-factor patient profiles | designed strata only — no trace, no baseline, no score; expected behaviours are documented in `strata.md`, not clinician-adjudicated                               | `packages/benchmark/data/v1/strata.md`                                                                                                                                                                                               | none until traced and re-recorded with services up (§Retrieval fixture gate); not part of the gated V1 baseline                                                                            |

Traces not referenced by a committed report remain gitignored by design. The
36 trace paths referenced by committed `report-*.json` files now have
exact-path `.gitignore` exceptions (25 present locally, 11 absent locally —
see §Dense, sparse, RAG and RAG-graph), so they are untracked-ready but
**not committed by the exception alone**. The committed report records the
trace path, trace hash and configuration hash, and the trace is re-recorded with
`bun run retrieval:trace:benchmark` against the same index, questions and flags.
The only retrieval trace committed to the repository is
`packages/benchmark/data/v1/retrieval-trace.jsonl`, which is the CI retrieval
fixture-gate input; the graph trace is not committed either.

### HNSW audit numbers (local run, not committed)

`packages/benchmark/runs/hnsw-audit-v2/audit.json` was recorded on 2026-12-08
against `pharmeazor_v2` with `BAAI/bge-m3`, `LIMIT 50`, and the V1 gold (61
references). It is gitignored, so these are the values it holds:

- The baseline run is labelled `exact-sequential`, but it returned **50 rows
  short on all 50 questions** and found 15/61 gold references at p50 1.7 ms. The
  audit records `buildMs: null`, so the HNSW index already existed when that run
  executed; a true sequential scan would return a full 50-row list. Read
  `exact_recall_at_limit` as agreement with that baseline run, not with a
  verified exact scan.
- HNSW variants: `ef=40, strict_order` returned full lists, exact agreement
  1.000 and **19/61 gold**; `ef=100` returned 0.970 and 18/61; `ef=200`
  returned 0.953 and 17/61. `ef=40` with `iterative_scan` off returned short
  lists and 15/61. p50 latency stayed between 1.4 and 4.4 ms across the runs.
- The default HNSW run afterwards again returned short lists and 15/61. That is
  the same truncation the retrieval docs describe: without
  `hnsw.iterative_scan = strict_order` the filtered scan stops at
  `hnsw.ef_search` rows before the SQL `LIMIT` is satisfied.

The audit is a dense-arm diagnostic on the V2 index, not a retrieval score: it
uses the V1 gold, which is the label set the V2 chunking remaps.

### The V2 data that exists

`packages/benchmark/data/v2/` contains:

- `manifest.json` - the evidence-cluster manifest over the V1 index, generated
  2026-11-29: 50 questions, 61 references/clusters, 39 unique exact ids, 7
  mirrored chunks, mean cluster size 1.11 (max 2), 397 exact-duplicate groups
  covering 888 chunks of the 7,245-chunk corpus, `goldHash 2916dce4…`, corpus
  fingerprint `d91e6bfe…`.
- `gold_evidence.jsonl` - one row per question with the V1 `exact_chunk_ids` and
  the 61 evidence clusters. This is the "V2 evidence gold" profile.
- `v1-gold-chunks.json` - the frozen V1 label text snapshot (`8186a370…`) the
  remap reads.
- `gold_evidence-v2labels.jsonl` and `gold_evidence-v2labels.manifest.json` -
  the V2 chunk-label remap onto the `chunk-identity-v2` index, generated
  2026-12-08: 39 V1 labels mapped, 208 exact-id occurrences (132 unique ids, of
  which **94 do not exist in the V1 index**), 61 clusters, 209 evidence-key
  memberships, 14 multi-label chunks, output hash `e85469c5…`. Descendants per
  label: min 1, mean 3.56, max 7.
- `gold-v2-chunk-map.jsonl` - 39 rows recording the per-label mapping method and
  the per-chunk match method, so the remap is auditable line by line.
- `report-baseline.json` and `report-candidate.json` - retrieval reports over the
  evidence gold. The baseline scores a V1 trace recorded at
  `data/v1/retrieval-trace.jsonl` with hash `1714f405…`, which is not the
  currently committed trace (`f2f9510f…`), so it is a historical report. The
  candidate scores `data/v2/retrieval-trace.jsonl` (now excepted in `.gitignore` but absent
  locally and not committed, config hash
  `ca81b842…`), so it is not reproducible from the checkout without re-recording
  that trace.
- `experiments/` - the experiment reports listed in the inventory table. Traces
  referenced by a committed report have exact-path `.gitignore` exceptions
  (untracked-ready, not thereby committed); other experiment traces and the
  Arabic question/variant inputs keep their existing treatment.

### Why the V1 chunks are still the selected index

1. **The selected benchmark artifacts are V1.** The committed CI trace, the fixture-gate
   baseline, the 50-question questions and gold annotations, and the published
   five-arm runs all label V1 chunk ids. The 50-question retrieval fixture gate is its own CI
   stage (`retrieval-gate`).
2. **`chunk-identity-v2` is a separate profile with a separate gold.** It
   changes every positional chunk id, so its labels must be remapped (39 V1
   labels become 208 V2 exact-id occurrences). The V2 label file references 94
   unique chunk ids that do not exist in the V1 index by design; scoring it
   against the V1 index would count them as misses. `docs/RETRIEVAL.md`
   §Section-aware chunking says the live index was built with the legacy
   chunker, and the V2 index lives in `pharmeazor_v2` for measurement.
3. **`graph-evidence-v1` is not an index.** It is an additive offline text model
   in `packages/modules/src/retrieval/graph-chunk.ts` with its own
   configuration and snapshot fingerprints; it never feeds the hybrid index or
   alters a chunk id (`docs/archive/GRAPH_CHUNKING_PROFILE.md`). Its
   `legacyChunkId` is diagnostic only.
4. **No measurement shows V2 winning overall.** With deterministic notes on both
   sides, `chunk-identity-v2` gains 8.67 pp evidence R@10 (51.33% vs 42.67%; the
   paired 95% CI is −4.33 to +21.67, so it includes zero), ties candidate@50 at
   72.00%, and roughly halves rerank p50 (941 vs 1,914 ms). With model notes, V2
   trails V1: 43.00% vs 62.67% evidence@10 and 65.33% vs 82.33% candidate@50.
   Exact-id recall is not comparable across chunkings (one V1 label fans out to
   5.3 V2 ids on average). The full record is
   `packages/benchmark/data/v2/experiments/chunk-identity-v2/README.md`.
5. **Promotion is a migration, not a flag.** The archive profile states that
   promoting the graph boundaries into the hybrid index would require
   contextualization, embedding, artifact, trace, gold-label and baseline
   migration as one reviewed change. The same applies to `chunk-identity-v2`:
   the V1 baseline is invalidated whenever chunking changes.

A separate measured candidate default is the 2:1 dense:lexical fusion weight. It
improves both indexes (V1 evidence@10 62.67% to 66.67%, V2 43.00% to 44.67%), but
adopting it would re-baseline the committed V1 CI trace, so it is recorded in the
chunk-identity README rather than shipped.

## Limitations

- Generation scores are a single-review adjudication of 250 answers. There is no
  two-reviewer agreement and no second LLM judge. The pharmacist signed off the
  dataset, not these answers.
- The `raw` arm's answer texts are not committed. `packages/benchmark/.gitignore`
  ignores `runs/*`, so a fresh checkout has only the C/P/I adjudication
  (`docs/data/v1-answer-adjudication.json`, which pins run
  `raw-20261205-235127-d49v58`) and the aggregates in this document. Re-scoring
  the raw arm needs a live provider run; the model, prompt hash and dataset
  hashes are in §Generation arms.
- `rag` and `rag-rerank` read the same 12 reranker-selected passages; the pair
  isolates ordering, not the full reranker stage. A true reranker-off arm needs
  a trace recorded with the reranker disabled.
- GraphRAG is measured and does not help on this set: -4 pp answer accuracy,
  -7.00 pp Recall@5, -3.00 pp Recall@10, -0.0188 MRR, -0.0223 nDCG@10, against
  +2.00 pp Recall@1 and +0.67 pp candidate@50. The graph arm is active but
  mostly reorders; it supplies 2 of 150 top-three slots.
- The corpus has no Arabic chunks (`fr` 4,605, `en` 2,640, `ar` 0). Arabic
  questions are answered by cross-lingual dense retrieval only; the lexical arm
  cannot contribute Arabic terms.
- Some gold chunks are document headers or packed sections rather than the exact
  answer sentence.
- The reranker's 3.00-point Recall@10 loss comes from three questions where a
  secondary reference moves out of the top 10; one question gains. Audit the
  labels before treating the loss as a retrieval regression.
- The relation audit is 30 of 2,330 text-derived relations, judged by one
  reviewer. It is a stratified random sample, not a simple random sample, so it
  is a coverage check, not a precision estimate of the frame; candidate relations
  remain approval-gated.
- The 12 reasoning scenarios score 12/12 (13/13 labels) against the pinned
  `d13453fd…` artifact (3,187 nodes / 14,869 edges), re-measured on 2026-12-09.
  The 2026-12-07 run against the earlier `6225e7…` artifact scored 11/12
  (12/13); that report is historical. The verifier passes with 48 facts, 486
  properties and 0 fact-level failures.
- `chunk-identity-v2` is indexed in a separate database for measurement. Every
  Candidate@50 number in the v1 sections of this document is v1. With
  deterministic notes it ties v1-det at 72.00% candidate@50 and gains 8.67 pp
  evidence@10; with model notes it reaches 65.33% candidate@50 and 43.00%
  evidence@10. See §V2: evidence gold and the current defaults.
- The benchmark is not a clinical validation and must not be presented as one.

## Teacher notes: status (2026-12-06)

| Teacher note                                                                                                                                             | Status                                | Where it is answered                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publish the full benchmark in the repository, not on MediaFire; all methods on the same 50 questions                                                     | Done                                  | This document; the CI retrieval trace is committed. The five generation runs and the graph trace are not (`runs/*` is gitignored).                                                                                                                                                                                                    |
| Define the metrics; explain why 51.7% and 78.3% are not multiples of 2%; state how many reference passages                                               | Done                                  | §Metric definitions and §Why 51.7%, 78.3% and 80.3% are not multiples of 2%. There are 61 references over 50 questions: 40 with one, 9 with two, 1 with three.                                                                                                                                                                        |
| State the number of out-of-corpus questions                                                                                                              | Done                                  | §What is in the set: **0 out-of-corpus**; the 3 `ABSTAIN` questions are in-corpus safety traps. Every question is `answerable_without_corpus = false`.                                                                                                                                                                                |
| Publish the source table and filtered corpus: per source, document count, date, method (ANPP by hand), before/after veterinary and 40-medicine filtering | Done                                  | [`sources.md`](./sources.md); executable filter `tooling/cleaning-lab/filter_corpus.py`; snapshot `docs/data/corpus-funnel.json`.                                                                                                                                                                                                     |
| Analyze retrieval failures before adding features; examine 10 missed questions                                                                           | Done                                  | [`retrieval-failures.md`](./retrieval-failures.md): 12 V1 failures, 9 detailed, plus the V2 fate split.                                                                                                                                                                                                                               |
| Reranker lowers Recall@10 from 64.7% to 61.7% and lowers nDCG@10                                                                                         | **Half corrected**                    | The Recall@10 pair is real at equal depth (12 passages). The nDCG drop was a bug in the old implementation: after the fix the reranker improves nDCG@10. See §nDCG correction and §The reranker claim.                                                                                                                                |
| Candidate@50 = 78.3%, so about 22% of references are not in the 50 candidates                                                                            | **Corrected metric, same conclusion** | V1 current trace: 80.33% macro / 78.69% micro (13 of 61 missing). About one in five references is still missing at 50. See §Retrieval arms.                                                                                                                                                                                           |
| 30 randomly drawn relations hand-verified in source text, separating extraction errors from linking errors                                               | Done                                  | §Relation extraction audit: extraction 12/30 (40.0%), linking 2/30 (6.7%), both 1/30 (3.3%), confidently wrong links 2/30.                                                                                                                                                                                                            |
| RAG vs GraphRAG at the answer level on the same 50 questions, at least 5 multi-hop, imposed model, LLM-alone reference                                   | Done                                  | §Answer-level review: RAG 41/50 (82%), GraphRAG 39/50 (78%), raw 25/50 (50%); the 9-question multi-hop subset is 9/9 vs 9/9. The ceiling is stated: candidate@50 80.33% macro / 78.69% micro (13 of 61 references missing).                                                                                                           |
| Rule engine on the 12 scenarios: expected vs obtained verdict (k/12)                                                                                     | **Done**                              | §Reasoning scenarios: 12/12 scenarios and 13/13 labels, re-measured on 2026-12-09 against the pinned `d13453fd…` artifact (3,187 nodes / 14,869 edges). `reasoning:scenarios:verify` passes with 48 facts, 486 properties and 0 fact-level failures.                                                                                  |
| Number of model conclusions rejected server-side on the 50 questions                                                                                     | **Not exercised**                     | §Reasoning scenarios: the benchmark path does not run the application's conclusion gate, so 0 were exercised; this is not a pass.                                                                                                                                                                                                     |
| Keep the closed text-excerpt path for every verdict; show unverified excerpts in a separate block, never as verdict proof                                | Done                                  | §Reasoning scenarios and §Relation extraction audit: extracted relations stay candidate-only and approval-gated; the graph arm joins the published register projection on the exact evidence quote; every benchmark citation is checked against the arm's candidate set (0 invalid in 250 answers).                                   |
| Do not widen the pool before fixing chunking; widen only if the remaining failures come from the pool                                                    | Done for v1; v2 pending               | §Retrieval arms and §Where the gold is lost: the v1 pool stayed at 50; 4 missing references sit at dense rank 49-99, 5 at 158-208, 4 at 964 or absent, and a depth-150 run bought no candidate at 3.2x latency.                                                                                                                       |
| Chunking v2 re-measurement                                                                                                                               | **Measured**                          | `chunk-identity-v2` is indexed in `pharmeazor_v2` (20,332 chunks, zero mixed sections). With deterministic notes it ties v1-det at candidate@50 72.00% and gains 8.67 pp evidence@10; with model notes it reaches 65.33% candidate@50 and 43.00% evidence@10. Rerank p50 falls from 1,914 to 941 ms. The published 80.33% remains v1. |

**Are the teacher's week-5 asks done?** All four deliverables are closed. Closed: the 30-relation table (§Relation extraction
audit), the answer-level RAG vs GraphRAG comparison with the LLM-alone
reference (§Answer-level review), and the Candidate@50 re-measurement after
`chunk-identity-v2` for both note profiles. The 12-scenario k/12 is 12/12
scenarios and 13/13 labels, re-measured on 2026-12-09 against the pinned
`d13453fd…` artifact. The teacher's
two method instructions are respected: the v1 pool was not widened before the
chunking change (depth 150 bought no candidate at 3.2x latency), and verdicts
stay on the closed excerpt path while the extracted-relation sample is
labelled candidate-only and never used as verdict proof.

The v1 benchmark is complete on the generation side: all five arms ran on the
same 50 questions, every answer was adjudicated, and the retrieval metrics are
computed from the committed trace. The answer-level result is that RAG is the
best system arm (41/50), the oracle ceiling is 49/50, and GraphRAG is 39/50. The
relation audit finds that the candidate graph is not publishable (1/30
end-to-end). The binding constraints are ranking (about one in five references
missing at 50; RAG still 8 questions behind the oracle), contraindication
completeness (the retrieval arms are at 3-4 of 9), and candidate relation
quality. Those are open problems, not solved ones.
