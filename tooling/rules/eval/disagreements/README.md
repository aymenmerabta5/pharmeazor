# Source disagreements (B5)

This folder is the annotation record for the course requirement "at least 10
real disagreements you spotted and annotated" between sources, plus the
retained-source decision log. It is a scaffold: **no disagreement is recorded
yet and none may be generated.** A pharmacist must read the two passages, decide
which source is retained, and write the record.

`docs/SUBMISSION.md` B5 currently reports the annotation record as not
delivered. That stays true until `annotations.jsonl` holds ten real,
pharmacist-written records and the verifier passes.

## Files

| File                        | Role                                                                 |
| --------------------------- | -------------------------------------------------------------------- |
| `manifest.json`             | Schema version, review status, thresholds, declared record counts.   |
| `annotation-template.jsonl` | One unlabelled row showing every required field. It is not a record. |
| `annotations.jsonl`         | The real record. Empty until a pharmacist annotates it.              |
| `README.md`                 | This workflow.                                                       |

## Annotation schema (one JSON object per line)

| Field                     | Required     | Meaning                                                                                               |
| ------------------------- | ------------ | ----------------------------------------------------------------------------------------------------- |
| `schemaVersion`           | yes          | `1`.                                                                                                  |
| `recordId`                | yes          | Unique id, `DA-01`, `DA-02`, ...                                                                      |
| `medicineId`              | yes          | The medicine the disagreement is about, e.g. `MED001`.                                                |
| `sectionCode`             | yes          | The section compared, e.g. `posologie`, `contre-indications`, `interactions`.                         |
| `claimType`               | yes          | `max_dose`, `contraindication`, `interaction_level`, or `other`.                                      |
| `claimTypeNote`           | when `other` | Short description of the claim type.                                                                  |
| `sourceA`, `sourceB`      | yes          | `{ chunkId, sourceId, authorityLevel, citation }` for each passage.                                   |
| `conflictingValues`       | yes          | `{ sourceA, sourceB }`: what each source states, verbatim (numbers exactly as written).               |
| `retainedSource`          | yes          | `"A"` or `"B"`: the source the system keeps.                                                          |
| `retentionReason`         | yes          | Why that source is kept, in clinical terms.                                                           |
| `authorityOverrideReason` | conditional  | Required when the retained source is not the higher-authority one, or when both have equal authority. |
| `annotator`               | yes          | The pharmacist's name.                                                                                |
| `annotatorRole`           | yes          | Must be `pharmacist`.                                                                                 |
| `annotationDate`          | yes          | `YYYY-MM-DD`.                                                                                         |

Authority is the registry scale in
`tooling/collection-lab/data/metadata/sources.csv`: **1 is the highest**
authority (official Algerian), 3 is foreign institutional, 4 is Algerian
professional, and 2 is reserved. A lower number wins.

## Workflow for the pharmacist

1. Pick one medicine and one section where two retrieved passages disagree.
   Keep both chunk ids and record where each passage comes from (document,
   section, page) in `citation`.
2. Copy the template line, or start from the previous record, and assign the
   next `recordId`.
3. Fill `medicineId` and `sectionCode` with the same pair only once: ten records
   must cover ten distinct medicine/section pairs.
4. Copy the two conflicting values verbatim. Do not round, convert units, or
   harmonise the wording. If both sides say the same thing, it is not a
   disagreement.
5. Choose `retainedSource`. If it is not the higher-authority source (or both
   are equal), write `authorityOverrideReason` explaining the clinical or
   documentary reason, e.g. a recent regulatory correction.
6. Fill `retentionReason`, `annotator`, `annotatorRole`, and `annotationDate`.
7. Append the line to `annotations.jsonl` and update
   `manifest.json` `record_counts` (`annotated`,
   `distinct_medicine_section_pairs`).
8. After the tenth distinct record, set `manifest.json` `review_status` to
   `pharmacist_annotated`.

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
  required, and non-negative declared counts.
- **Record schema**: every required field has the right type; `claimType` is
  declared; `retainedSource` is `A` or `B`; `annotatorRole` is `pharmacist`; the
  date is a real `YYYY-MM-DD`.
- **Placeholders**: empty values, `TODO`/`TBD`, `<...>` template tokens, and
  identical values on both sides are rejected. An empty annotator is not an
  annotation.
- **Distinctness**: unique `recordId`, unique medicine/section pair, and two
  different chunk ids per record.
- **Authority**: the retained source must have the higher authority (lower
  number). Retaining the other source, or either at equal authority, requires
  a non-placeholder `authorityOverrideReason`.
- **Manifest counts**: `record_counts` must match the file exactly.

Verdicts:

| Verdict                    | Meaning                                                                              | Exit |
| -------------------------- | ------------------------------------------------------------------------------------ | ---- |
| `PASS`                     | At least 10 valid records, 10 distinct pairs, counts match, review status completed. | 0    |
| `INSUFFICIENT_ANNOTATIONS` | The file is valid but holds fewer than 10 records/pairs. This is the current state.  | 2    |
| `FAIL`                     | A schema, placeholder, duplicate, authority, or manifest problem.                    | 1    |

The verifier does not check the annotator's professional credentials, does not
resolve the chunk ids against the corpus, and does not judge which source is
clinically correct. It checks that the record is complete, honest, and
internally consistent; the pharmacist owns the judgement.

## Test

```bash
bun test tooling/rules/scripts/verify-source-disagreements.test.ts
```

The test builds temporary in-memory fixtures (a valid 10-record sample and
several invalid ones). No fabricated record is written to `annotations.jsonl`.
