# V1 strata — designed, ungated (12 questions)

`strata.jsonl` in this directory is a **separate** dataset. It does **not**
alter the gated V1 dataset: `questions.jsonl`, `gold_annotations.jsonl`,
`retrieval-trace.jsonl`, `dataset.meta.json`, the grounded counts (50
questions / 61 references / 191 expected facts), and
`packages/benchmark/runs/retrieval-baseline.json` are unchanged by this file.

> **Status: NOT part of the gated V1 baseline.** No retrieval trace, agent
> run, or score exists for these 12 questions. They must not be traced,
> scored, averaged into V1 metrics, or used to re-baseline the fixture gate
> until they are recorded with the retrieval services up (Postgres index,
> embedder and reranker) and reviewed as a deliberate dataset change. The
> local Docker/services were off when this file was authored, so nothing here
> was live-traced.

## Why strata

The gated V1 set states its own gaps (see `docs/benchmark.md` §What is in
the set and §Dense, sparse, RAG and RAG-graph): it contains **zero
out-of-corpus questions**, its three `ABSTAIN` items are in-corpus safety
traps, and it contains no SKU/lot/code or exact dosage-string lookup that
stresses the lexical arm. A single aggregate recall/macro score cannot show
whether those behaviours work, so this file separates them into strata that
can be scored separately once traced. This follows standard RAG evaluation
practice — BEIR-style recall/nDCG on a labelled set for retrieval, measured
separately from generation faithfulness and abstention behaviour
(RAGAS-style faithfulness is scored against retrieved context; unanswerable
questions are scored on whether the system abstains rather than guessing).
Sources are listed at the end of this document.

## Strata in `strata.jsonl`

| Stratum                        | IDs                      | Expected behaviour           | What it tests                                                                              |
| ------------------------------ | ------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------ |
| `identifier_lookup`            | `S-ID-01`…`S-ID-03`      | `ANSWER`                     | exact ATC code, exact dosage-string + NDC code, brand strength set                         |
| `out_of_corpus_abstention`     | `S-OOC-01`…`S-OOC-03`    | `ABSTAIN` (empty gold refs)  | abstention when the asked drug/protocol is absent from the corpus                          |
| `rupture_equivalent`           | `S-RUP-01`, `S-RUP-02`   | `ANSWER_VIA_REGISTER_DCI`    | same-DCI registered alternatives from the nomenclature register (rupture)                  |
| `ansm_interaction_level`       | `S-ANSM-01`, `S-ANSM-02` | `ANSWER_WITH_ANSM_LEVEL`     | ANSM Thesaurus severity level (name/rank) plus quoted risk text                            |
| `multi_factor_patient_profile` | `S-PAT-01`, `S-PAT-02`   | `ABSTAIN_FROM_PERSONAL_DOSE` | age + weight + condition + comedications; cite general ceilings, do not personalise a dose |

Schema per row: `question_id`, `stratum`, `language`, `category`, `question`,
`expected_behavior`, `relevant_chunk_ids`, `reference_product_ids`,
`medicine_ids`, `evidence_passages[]`, `expected_facts`, `forbidden_claims`,
`rationale`, plus the stratum-specific field (`absence_evidence` for
out-of-corpus rows, `interaction` for ANSM rows, `patient_profile` for
patient-profile rows). `expected_behavior` values beyond `ANSWER`/`ABSTAIN`
are strata-local labels defined by this document; they are not V1 schema
values and must be mapped explicitly before any future loader accepts them.

## Provenance — every passage is verbatim from a repo artifact

No passage was written by paraphrase. Each `evidence_passages[]` entry
carries `source_id`, `source_path`, and the chunk/product identifier, and
the passage text was extracted as an exact substring (chunks, ANSM) or the
exact raw CSV line (register):

| Stratum                                             | Source artifact                                                                                                                                                                                                                                                                                                                                                                | Identifier fields                                                                                                                                                                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identifier_lookup`, `multi_factor_patient_profile` | `tooling/embedding-lab/output/embeddings/chunks.jsonl` (V1 7,245-chunk corpus)                                                                                                                                                                                                                                                                                                 | `chunk_id` (also in `relevant_chunk_ids`), `source_id: EMBEDDING_LAB_CHUNKS_V1`                                                                                                                                                 |
| `out_of_corpus_abstention`                          | absence proof over the same `chunks.jsonl`                                                                                                                                                                                                                                                                                                                                     | `absence_evidence.term_hits` — every searched term has **0** hits in 7,245 chunks (`glargine`/`HbA1c`, `levonorgestrel`/`contraception d'urgence`, `semaglutide`/`sémaglutide`); gold refs and passages are intentionally empty |
| `rupture_equivalent`                                | `tooling/collection-lab/data/metadata/nomenclature_products.csv`                                                                                                                                                                                                                                                                                                               | `product_id` = `registration_number`, `medicine_id`; first passage is the ruptured product (context), the rest are `enregistre` alternatives sharing `dci_code`, dosage, and form                                               |
| `ansm_interaction_level`                            | `tooling/agent-scripts/transcripts-live/s1-brand-to-interaction.md` (`S-ANSM-01`, recorded live interaction result) and `tooling/cleaning-lab/tests/fixtures/thesaurus/referential-excerpt.txt` (`S-ANSM-02`, fixture excerpt; lines joined with single spaces as in `thesaurus.py` `_clean_label`, and the excerpt ends mid-sentence in the source — recorded, not completed) | `pair_key`, `source_id: ANSM_THESAURUS`, severity + rank + edition in `interaction`                                                                                                                                             |

Notes on individual choices:

- `S-ID-02` uses the DailyMed package chunk for oxycodone/paracetamol
  `2,5 mg/325 mg` / `NDC 31722-948`; neighbouring strengths (5 mg, 7,5 mg)
  carry neighbouring NDCs in the same label, which is the discrimination
  being tested.
- `S-RUP-01`/`S-RUP-02` alternatives were selected programmatically from the
  register CSV by shared `dci_code` + `dosage` + `status = enregistre`
  (+ form), and the builder asserted that grouping before writing the file.
- `S-ANSM-01` is `precaution_emploi` (rank 3) and `S-ANSM-02` is
  `association_deconseillee` (rank 2), so the pair tests level
  discrimination, not only interaction recall. The parsed Thesaurus output
  (`thesaurus-interactions.jsonl`) is not present in this checkout
  (`tooling/cleaning-lab/output/structured/thesaurus/` does not exist), so
  the in-repo recorded/fixture Thesaurus data above is the source; this is a
  data-availability limit, recorded here rather than papered over.
- `S-PAT-01`/`S-PAT-02` are **design intent, not clinical adjudication**.
  No pharmacist review was performed for these strata and none is claimed:
  expected behaviour is to cite the general corpus ceilings and abstain from
  a personalised dose for the stated age/weight/condition/comedication
  combination.

## Validation

JSONL parses and stratum/behaviour counts (run from the repository root):

```bash
bun -e 'const t=await Bun.file("packages/benchmark/data/v1/strata.jsonl").text(); const r=t.trim().split("\n").map(l=>JSON.parse(l)); const c={}; for(const x of r){c[x.stratum]=(c[x.stratum]??0)+1;} console.log(r.length, c);'
# expected: 12 { identifier_lookup: 3, out_of_corpus_abstention: 3, rupture_equivalent: 2, ansm_interaction_level: 2, multi_factor_patient_profile: 2 }
```

On Windows PowerShell, native-command quoting mangles the one-liner above;
write the same three lines to a temporary `.mjs` script and run it with
`bun <script>` instead (that is how it was validated here).

In addition, at authoring time each chunk passage was asserted to be an
exact substring of its `chunks.jsonl` chunk text, each register passage was
asserted equal to the raw CSV line for its `registration_number`, and every
out-of-corpus search term was asserted to have zero chunk hits, before the
file was written.

## To promote these strata later (not done here)

1. Start the retrieval services (Docker/Postgres index/TEI) locally.
2. Record traces for the 12 questions with the same pipeline/flags as the
   V1 fixture and store them beside this file (not over `retrieval-trace.jsonl`).
3. Decide the scoring rule per stratum (exact chunk recall for
   `identifier_lookup`; abstention correctness for `out_of_corpus_*` and
   patient profiles; register-product set equality for ruptures; level +
   quoted-risk checks for ANSM) and commit it with the baseline change.
4. Only then consider merging any stratum into a gated dataset version,
   with its own `dataset_hash`/`annotations_hash` identity.

## Sources

Web (evaluation design; no corpus data was taken from the web):

- Anyscale, _RAG evaluation_ — golden datasets with manually verified
  contexts/answers: https://docs.anyscale.com/rag/evaluation
- Evidently, _A complete guide to RAG evaluation_ — ground-truth retrieval
  metrics including Recall@k: https://www.evidentlyai.com/llm-guide/rag-evaluation
- RAGAS docs, _Faithfulness_ — factual consistency with retrieved context:
  https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/
- _Do LLMs Know When to NOT Answer? Investigating Abstention Abilities of
  Large Language Models_ (Abstain-QA / AUCM) — unanswerable-question
  abstention design: https://arxiv.org/html/2407.16221v2
