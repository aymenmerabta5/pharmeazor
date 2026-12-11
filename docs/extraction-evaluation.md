# Extraction and relevance evaluation (WP1)

Date: 2026-12-10. Every number below was produced by the commands in the
"Reproduction" sections and is stored in a committed snapshot.

> **Annotation provenance:** the references in this report are
> **"AI-assisted annotation, pharmacist review pending"**. They were read and
> labelled by an AI subagent against the documents; they are _not_ hand-verified
> until a pharmacist has reviewed every row.

| Evaluation                 | Sample                                                      | Script                                                                  | Numbers snapshot                             |
| -------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| A. Section extraction (F2) | `tooling/cleaning-lab/eval/extraction/notice-sample.json`   | `build_notice_sample.py`, `collection-lab/src/extraction/evaluation.py` | `docs/data/extraction-evaluation.json`       |
| B. Relevance filter (F1)   | `tooling/cleaning-lab/eval/relevance/relevance-labels.json` | `tooling/cleaning-lab/eval/relevance/evaluate_relevance.py`             | `docs/data/relevance-filter-evaluation.json` |

---

# A. Section extraction accuracy (F2)

## What is measured

The structured extractor of `collection-lab` (`extract_document_sections` in
`src/extraction/section_extractor.py`, the function the `extract` pipeline
command calls) is scored on four mandatory sections - indications,
contraindications, posology, interactions - of 20 patient notices. The
reference is the committed `notice-sample.json`, which stores for every notice
and section the exact character span of the section body in the clean Markdown
plus the verbatim quote at that span.

## Sample construction

- Corpus: `tooling/cleaning-lab/output/documents` - 146 clean patient notices
  (5 further notices are duplicates), all BDPM_FR French notices for the 40
  target medicines.
- Selection (`build_notice_sample.py`): stratified by completeness class with a
  proportional quota - **7 notices where the cleaner found all four key
  sections, 13 where at least one is missing** - and spread over medicines (no
  medicine appears twice while the class has candidates). Order within a class
  is `sha256(document_id)`, so the sample is reproducible.
- Result: **20 notices, 20 distinct medicines**, 19,487-41,548 characters each.
  Cleaner gaps inside the sample: indications 2, contraindications 4, posology 9,
  interactions 0.

## Annotation method

- An independent heading rule over the Markdown body recognises both Markdown
  headings and plain-text leaflet headings (some notices write the questions as
  plain lines), and skips the duplicated table of contents (a numbered run 1..n
  immediately followed by a second "1.").
- Gold span = **the section body only**: it starts after the heading line and
  ends at the next section heading. Offsets are Python character (Unicode code
  point) indices into the file decoded as UTF-8, front matter included.
- The cleaner's published section map is used only as a cross-check; when it
  disagreed the independent rule was kept and the disagreement is recorded in
  each span's `cleaner_hint`/`note`.
- The builder asserts `file[start:end] == quote` for all 80 spans, so every
  quote is verbatim at its offsets. All 80 rows are `FOUND` (the four sections
  exist in all 20 notices).

## Pipeline under test

- The extractor is fed the **clean Markdown body** (YAML front matter stripped)
  of the same file the gold offsets refer to. This makes the span comparison
  exact and matches the corpus the retrieval stack indexes.
- Defaults: no AI fallback, no OCR, heading-based extraction.
- Limitation: the production notice path reads the original HTML/PDF. Raw-HTML
  input is not covered by this evaluation.

## Boundary-matching rule

1. The extracted section content is located back in the source by an exact
   search on whitespace-normalised text; if that fails, a fuzzy alignment
   (`difflib` matching blocks) is accepted only when it covers at least half of
   the extracted text.
2. A predicted section **matches** the gold section when its located span
   covers **at least 50% of the gold span** (`gold_coverage >= 0.5`). This is the
   primary overlap rule.
3. An **exact-boundary** match (identical start and end offsets) is counted
   separately as a stricter diagnostic.
4. A `FOUND` prediction that does not match counts as a **false positive**, and
   its gold section counts as a **false negative** (a wrong boundary is both).

## Results

Denominators: 20 gold sections per section key (80 gold positives), 79 predicted
positives in total.

| section            | gold pos. | predicted pos. |  TP |  FP |  FN | precision | recall |     F1 | exact boundary |
| ------------------ | --------: | -------------: | --: | --: | --: | --------: | -----: | -----: | -------------: |
| indications        |        20 |             20 |  20 |   0 |   0 |    1.0000 | 1.0000 | 1.0000 |          20/20 |
| contre_indications |        20 |             19 |  19 |   0 |   1 |    1.0000 | 0.9500 | 0.9744 |          19/19 |
| posologie          |        20 |             20 |  19 |   1 |   1 |    0.9500 | 0.9500 | 0.9500 |          19/19 |
| interactions       |        20 |             20 |  20 |   0 |   0 |    1.0000 | 1.0000 | 1.0000 |          19/20 |

- **Micro** (pooled): TP 78, FP 1, FN 2 - precision **0.9873**, recall **0.9750**,
  F1 **0.9811**.
- **Macro** (mean of the four sections): precision **0.9875**, recall **0.9750**,
  F1 **0.9811**.
- Extraction rate (recall, i.e. share of gold sections extracted with a
  matching span): **78/80 = 0.9750**. Status-only rate (extractor returned
  `FOUND` at all): 79/80.
- Among TPs the mean gold coverage is **1.0** for every section; mean IoU is 1.0
  except interactions (**0.952**: 19 spans at 1.0 and one span with a different
  end boundary, `EX009` predicted `[10372, 13496)` vs gold `[10372, 10494)`,
  IoU 0.039).

## Error analysis

Both errors are on `EX006` (`MED014__SRC_BDPM_FR__DOC002`, amoxicillin +
clavulanate):

- **FN - contraindications:** the notice writes the heading as plain text,
  "Ne donnez jamais AMOXICILLINE ... à votre enfant :", and the notice detector
  has no `ne donnez jamais` pattern (it recognises "ne prenez jamais" and
  "n'utilisez jamais"). It returned `NOT_FOUND_IN_DOCUMENT`.
- **FP+FN - posology:** the extracted span `[13503, 14704)` starts at the right
  place but ends after 21% of the gold span `[13503, 19229)`. The extractor
  stopped at the in-section question "Comment administrer AMOXICILLINE ... ?",
  which it treated as a section boundary.

## Reproduction

```bash
# rebuild / verify the committed sample (no write with --check)
python tooling/cleaning-lab/eval/extraction/build_notice_sample.py --check

# score the extractor (writes data/evaluation/notice_sample_metrics.json)
cd tooling/collection-lab
python main.py extract-eval --score
```

The snapshot `docs/data/extraction-evaluation.json` is a copy of
`tooling/collection-lab/data/evaluation/notice_sample_metrics.json` produced by
that command.

## Limits

- One AI annotator, no pharmacist review: inter-annotator agreement cannot be
  reported yet.
- The notice corpus in this checkout is only BDPM_FR French notices; English or
  Arabic notices are not covered.
- The extractor is evaluated on cleaned Markdown, not on the original HTML/PDF.
- A repeated section (e.g. interactions appearing again after posology) is
  represented by its first contiguous gold block only; a merged extractor
  output can therefore differ from gold for structural, not clinical, reasons.
- The 50% coverage threshold is a choice; exact-boundary rates are reported for
  transparency.

---

# B. Relevance filter evaluation (F1)

## What is measured

The pair of checks the collection pipeline applies to a downloaded document:

- `classify_usage` (`collection-lab/src/validation/usage.py`) - human medicine,
  veterinary, register record, administrative act;
- `check_medicine_relevance` (`collection-lab/src/validation/validate.py`) -
  does the document name the target medicine's substances?

A document is **kept** when `classify_usage == HUMAN_MEDICINE` **and**
`check_medicine_relevance == verified`.

## Labelled sample

- Candidate pool: the 463 collected rows of `documents.csv` whose file exists
  locally, de-duplicated by content hash - **338 unique documents**.
- Stratified over `(source_id, document_type)` with a proportional quota
  (minimum one per stratum), deterministic order `sha256(document_id)`:
  BDPM_FR/smpc 22, DAILYMED/label 21, ANPP_RCP/smpc 4, BDPM_FR/nomenclature 1,
  PHARMNET_CATALOG/nomenclature 1, SANTE_MSP/nomenclature 1 - **50 documents**.
- Each document was read (text extracted by the pipeline's own `extract_text`)
  and labelled `relevant` / `not_relevant`, with a verbatim evidence quote and a
  rationale in `relevance-labels.json`. The evaluator refuses a label whose
  evidence quote is not verbatim in the document or whose file hash changed.
- **Labels: 39 relevant, 11 not relevant.**

**Relevance definition:** relevant = a clinical document for human use whose
principal active substance set (as declared in its title/denomination or main
composition statement) equals the target medicine's active substance set;
salts and auxiliary ingredients are ignored. Register listings, administrative
acts and veterinary products are not relevant. A **lenient** variant is
reported too: relevant when the document contains all target substances and is
a human medicine document, extra substances allowed.

## Results

Stage verdicts on the 50 documents: usage - 47 `HUMAN_MEDICINE`, 3
`REGISTER_RECORD`; identity - 50 `verified`. 47 documents are kept.

### Primary definition (exact product identity)

|  TP |  FP |  FN |  TN |  precision |     recall |         F1 |
| --: | --: | --: | --: | ---------: | ---------: | ---------: |
|  39 |   8 |   0 |   3 | **0.8298** | **1.0000** | **0.9070** |

False positives (8) - every one is a document that contains the target
substance but is not a document about the target medicine:

| document                       | target        | why it is not relevant                              |
| ------------------------------ | ------------- | --------------------------------------------------- |
| `MED001__SRC_ANPP_RCP__DOC004` | paracetamol   | XAMADOL is paracetamol + tramadol                   |
| `MED013__SRC_DAILYMED__DOC001` | amoxicillin   | amoxicillin + clavulanate (that medicine is MED014) |
| `MED024__SRC_ANPP_RCP__DOC001` | metronidazole | spiramycin + metronidazole                          |
| `MED025__SRC_DAILYMED__DOC002` | gentamicin    | Mometamax, a veterinary otic suspension for dogs    |
| `MED027__SRC_ANPP_RCP__DOC001` | amlodipine    | amlodipine + valsartan                              |
| `MED027__SRC_DAILYMED__DOC003` | amlodipine    | olmesartan + amlodipine + hydrochlorothiazide       |
| `MED028__SRC_BDPM_FR__DOC001`  | nifedipine    | atenolol + nifedipine                               |
| `MED032__SRC_DAILYMED__DOC002` | losartan      | losartan + hydrochlorothiazide                      |

False negatives: **none** - all 39 relevant documents were kept.

### Lenient definition (contains all target substances)

|  TP |  FP |  FN |  TN |  precision |     recall |         F1 |
| --: | --: | --: | --: | ---------: | ---------: | ---------: |
|  46 |   1 |   0 |   3 | **0.9787** | **1.0000** | **0.9892** |

The only false positive is the veterinary Mometamax document: the usage
classifier returns `HUMAN_MEDICINE` for it because its text has the structure of
a medicine label. The three register extracts are correctly rejected as
`REGISTER_RECORD`.

## Interpretation

- The filter has perfect recall on this sample: no relevant document was lost.
- Its precision loss comes from two behaviours: it accepts fixed-dose
  combinations that merely contain the target substance (7 of 8 false
  positives), and it does not recognise a veterinary otic product as
  veterinary (1 of 8).
- Under the lenient definition - which matches the filter's own documented
  substance-based contract - only the veterinary miss remains.

## Reproduction

```bash
python tooling/cleaning-lab/eval/relevance/evaluate_relevance.py
```

It re-derives the sample from `documents.csv`, validates the committed labels
and writes `docs/data/relevance-filter-evaluation.json` (per-document verdicts,
confusion matrices and FP/FN lists are in the snapshot).

## Limits

- One AI annotator, no pharmacist review; the labels are AI-assisted.
- The sample is representative of the collected corpus, which is mostly
  relevant (39/50): negatives are few and precision has a wide uncertainty.
- Combination products are a definitional judgement; both the exact and the
  lenient definitions are reported rather than one hidden number.
- Only documents with a local file were sampled; 186 metadata rows without a
  file are out of scope.

---

# Test gates

- `collection-lab`: `python -m pytest tests -q` - **149 passed, 8 skipped**
  (skips: the official nomenclature workbook is not in this checkout).
  The project has no `.venv` with pytest in this checkout, so pytest 9.1.1
  from another local virtual environment was exposed on `PYTHONPATH`; no
  package was installed.
- `cleaning-lab`: `python -m pytest tests -q` - **22 passed, 18 subtests
  passed**.
