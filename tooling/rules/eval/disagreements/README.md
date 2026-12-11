# Source disagreements (B5)

This folder is the annotation record for the course requirement "at least 10
real disagreements you spotted and annotated" between sources, plus the
retained-source decision log.

`annotations.jsonl` now holds eleven machine-assisted records covering eleven
distinct medicine/section pairs: eight contradictions and three omission
divergences. They were found by scanning the cleaned corpus and every quote was
re-read from its file by the verifier. **No pharmacist has reviewed them**:
`review_status` is `machine_annotated_pending_pharmacist_review` and the
verifier's verdict for this state is `PASS_PENDING_PHARMACIST_REVIEW`, never
`PASS`. A pharmacist must confirm or correct each record before the dataset can
be marked `pharmacist_annotated`. The method, the decision table and the limits
are in `docs/conflict-decisions.md`.

An **omission divergence** is not a contradiction: source A states a
restriction or an approved indication, and source B's complete corresponding
section (recorded by its section span) does not state it at all. It never means
that B found the claim safe - the display text says "A states X; B is silent".

Record ids are stable across review rounds. `DA-02`, `DA-06` and `DA-10` do
not exist: blind audits rejected them (subset; false combination context;
route-explained pregnancy threshold) and they were removed rather than reused.

## Files

| File                        | Role                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `manifest.json`             | Schema version, review status, thresholds, declared record counts.                                            |
| `annotation-template.jsonl` | One unlabelled row showing every required field. It is not a record.                                          |
| `annotations.jsonl`         | The record: eleven machine-assisted entries pending pharmacist review.                                        |
| `record-specs.json`         | The record specs (quote markers, comparability fields, rationale) the builder turns into `annotations.jsonl`. |
| `README.md`                 | This workflow.                                                                                                |

## Annotation schema (one JSON object per line)

The original human-annotation fields are unchanged; machine-assisted records
add the evidence fields marked below.

| Field                           | Required         | Meaning                                                                                                                                                                                 |
| ------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                 | yes              | `1`.                                                                                                                                                                                    |
| `recordId`                      | yes              | Unique id, `DA-01`, `DA-02`, ...                                                                                                                                                        |
| `medicineId`                    | yes              | The medicine the disagreement is about, e.g. `MED001`.                                                                                                                                  |
| `sectionCode`                   | yes              | The claim section key, e.g. `dosage`, `contraindications`, `pregnancy`, `indications`.                                                                                                  |
| `claimSection`                  | machine-assisted | Equal to `sectionCode`; the pair key is medicine + claim section.                                                                                                                       |
| `claimScope`                    | machine-assisted | `clinical` or `registration` (same vocabulary as `@repo/contracts`).                                                                                                                    |
| `parameterClass`                | machine-assisted | `substance` (the parameter is a property of the molecule, so presentation may differ between sources with a justification) or `product` (needs matched route/form/strength/population). |
| `divergenceType`                | machine-assisted | `contradiction` (both state the parameter with different values) or `omission` (A states it, B's complete section is silent).                                                           |
| `omittedTextA` / `omittedTextB` | omission only    | The restriction/indication text as it appears in A, and the corresponding term in B's language that must be absent from B's section.                                                    |
| `display`                       | omission only    | Must read "A states X; B is silent" and must never imply that B found the claim safe.                                                                                                   |
| `sourceA.sectionStart/End`      | omission only    | Offsets of A's complete section; A's quote must lie inside it.                                                                                                                          |
| `sourceB.sectionStart/End`      | omission only    | Offsets of B's complete section; B's quote is that complete span.                                                                                                                       |
| `claimType`                     | yes              | `max_dose`, `contraindication`, `interaction_level`, `indication`, or `other`.                                                                                                          |
| `claimTypeNote`                 | when `other`     | Short description of the claim type.                                                                                                                                                    |
| `sourceA`, `sourceB`            | yes              | `{ chunkId, sourceId, authorityLevel, citation }` for each passage.                                                                                                                     |
| `sourceA.file` etc.             | machine-assisted | Repository-relative corpus file, verbatim `quote`, and `start`/`end` character offsets (UTF-16 indices into the file read as UTF-8).                                                    |
| `routeA`, `routeB`              | machine-assisted | Route of each passage: `oral`, `rectal`, `topical`, `intravenous`, `ophthalmic`, `inhalation`, `sublingual`, `transdermal`.                                                             |
| `formA`, `formB`                | machine-assisted | Form of each passage: `tablet`, `capsule`, `suppository`, `gel`, `suspension`, `solution`, `injection`, `cream`, `ointment`, `powder`.                                                  |
| `populationA`, `populationB`    | machine-assisted | `adult`, `child`, `pregnant`, `breastfeeding`, `general`.                                                                                                                               |
| `equivalenceNote`               | when they differ | Why two passages that differ in route, form, strength or population are still comparable.                                                                                               |
| `strengthA`, `strengthB`        | machine-assisted | Strength of each passage, e.g. `250 mg` or `325 mg tablet`.                                                                                                                             |
| `refutationAttempt`             | machine-assisted | What was searched to disprove the conflict and why the search failed to disprove it.                                                                                                    |
| `conflictingValues`             | yes              | `{ sourceA, sourceB }`: what each source states, verbatim (numbers exactly as written).                                                                                                 |
| `conflictType`                  | machine-assisted | `numeric`, `complementary`, `opinion`, `freshness`, or `authority` (same taxonomy as `authority.ts`).                                                                                   |
| `retainedSource`                | yes              | `"A"` or `"B"`: the source the system keeps.                                                                                                                                            |
| `retainedSourceId`              | machine-assisted | Must be the `sourceId` of the retained passage.                                                                                                                                         |
| `retentionReason`               | yes              | Why that source is kept, in clinical terms.                                                                                                                                             |
| `rationale`                     | machine-assisted | What the two passages say and why the difference matters.                                                                                                                               |
| `authorityOverrideReason`       | conditional      | Required when the retained source is not the higher-authority one, or when both have equal authority.                                                                                   |
| `annotator`                     | yes              | `machine-assisted` for these records; a pharmacist's name for a human record.                                                                                                           |
| `annotatorRole`                 | yes              | `machine-assisted` or `pharmacist`.                                                                                                                                                     |
| `reviewStatus`                  | machine-assisted | `machine_annotated_pending_pharmacist_review`; a machine never claims pharmacist review.                                                                                                |
| `annotationDate`                | yes              | `YYYY-MM-DD`.                                                                                                                                                                           |

Authority is the registry scale in
`tooling/collection-lab/data/metadata/sources.csv`: **1 is the highest**
authority (official Algerian), 3 is foreign institutional, 4 is Algerian
professional, and 2 is reserved. A lower number wins.

## Workflow

1. Machine-assisted pass (already done): scan the cleaned corpus for passages
   of the same medicine and claim section from sources of different authority
   whose claims differ, resolve each quote's exact offsets, and record the
   higher-authority source as retained.
2. Pharmacist review (outstanding): read both quoted passages, confirm the
   disagreement is real, correct the retained source or the values if needed,
   then set `annotator`, `annotatorRole: "pharmacist"`, `annotationDate`, and
   finally `review_status: "pharmacist_annotated"` in the manifest.

Never invent a passage, a chunk id, a value, or a reviewer. If a field is
uncertain, leave the record out and write down why.

## How the verifier decides

Run (read-only, no writes):

```bash
bun tooling/rules/scripts/verify-source-disagreements.ts
bun tooling/rules/scripts/verify-source-disagreements.ts --json
```

There is no `tooling/rules/package.json`, so the command is not a package
script; invoke the file with `bun` directly.

The verifier validates:

- **Manifest**: `schema_version` 1, a known `review_status`, the pharmacist
  requirement, the claim-type vocabulary, `min_records >= 10`, distinct pairs
  required, non-negative declared counts, and a consistent `annotation_mode`.
- **Record schema**: every required field has the right type; `claimType` is
  declared; `claimScope` and `conflictType` use the shared vocabulary;
  `retainedSource` is `A` or `B`; `retainedSourceId` matches it;
  `annotatorRole` is `pharmacist` for a human record and `machine-assisted`
  for a machine record; the date is a real `YYYY-MM-DD`.
- **Placeholders**: empty values, `TODO`/`TBD`, `<...>` template tokens, and
  identical values on both sides are rejected. An empty annotator is not an
  annotation.
- **Distinctness**: unique `recordId`, unique medicine/section pair, unique
  source pair, two different chunk ids, and two different files per record.
- **Values**: each conflicting value must be contained in its quoted passage;
  the two values must differ.
- **Authority**: the retained source must have the higher authority (lower
  number). Retaining the other source, or either at equal authority, requires
  a non-placeholder `authorityOverrideReason`.
- **Evidence** (when the manifest requires it): each quote is re-read from its
  file and must equal the file text at `start`/`end` exactly; the recorded
  `sourceId` and `authorityLevel` must be the document's own front matter; the
  `chunkId` must be exactly `artifact_id@start`; the `medicineId` must be
  declared by the document.
- **Divergence type**: an omission record needs both complete section spans,
  A's quote inside A's span, B's quote equal to B's whole span, `omittedTextA`
  present in A's quote, `omittedTextB` absent from B's section (case- and
  diacritic-insensitive), `conflictingValues.sourceB` equal to `silent`, and a
  `display` that says "B is silent" without implying safety. A contradiction
  record may not carry omission fields. A record also fails when one quote is
  contained in the other or one value is stated by the other source's quote.
- **Manifest counts**: `record_counts` must match the file exactly.

Verdicts:

| Verdict                          | Meaning                                                                                             | Exit |
| -------------------------------- | --------------------------------------------------------------------------------------------------- | ---- |
| `PASS`                           | At least 10 valid records, 10 distinct pairs, counts match, pharmacist review completed.            | 0    |
| `PASS_PENDING_PHARMACIST_REVIEW` | The machine-assisted record is valid, but no pharmacist has reviewed it. This is the current state. | 0    |
| `INSUFFICIENT_ANNOTATIONS`       | The file is valid but holds fewer than 10 records/pairs.                                            | 2    |
| `FAIL`                           | A schema, placeholder, duplicate, authority, evidence, or manifest problem.                         | 1    |

The verifier does not judge which source is clinically correct, and it does not
check the annotator's professional credentials. It checks that the record is
complete, honest, and internally consistent; the pharmacist owns the clinical
judgement.

## Test

```bash
bun test tooling/rules/scripts/verify-source-disagreements.test.ts
```

The unit test is self-contained: it writes a small fixture corpus (source
documents with front matter plus annotation records) into a temporary directory
and exercises every verifier rule against it. It never reads
`tooling/cleaning-lab/output`, which is gitignored and absent in a fresh
checkout or CI.

Verifying the real record against the real corpus is a separate integration
entry point:

```bash
bun tooling/rules/scripts/verify-source-disagreements.ts
```

It fails closed when the corpus is missing (every quoted file is reported as
"cannot read"). Regenerate the corpus with `python run.py` in
`tooling/cleaning-lab` first.
