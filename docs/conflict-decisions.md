# Source conflicts and retained sources (WP2 / brief F5)

This page records the source disagreements found in the local corpus, the
source retained for each one, and why. It is the companion of
`tooling/rules/eval/disagreements/annotations.jsonl`.

> **Status: machine-assisted; clinical sign-off is not pursued.** The
> annotations were produced with a scan-and-verify tool, not by a pharmacist.
> Nothing here claims that a pharmacist agreed with a retained source. The
> manifest keeps the identity string
> `machine_annotated_pending_pharmacist_review`, and the verifier's verdict for
> this state is `PASS_PENDING_PHARMACIST_REVIEW`, never `PASS`. The annotation
> status is preserved as data; it is not a promise that a review will happen.

## Method

Every candidate is extracted from the cleaned corpus by
`tooling/rules/scripts/scan-source-disagreements.ts` (all number+unit tokens per
medicine and section, paired only within the same medicine), ranked by value
difference or sentence similarity, and then vetted by hand: the parameter is
named, both complete relevant sections are read, and a refutation pass searches
the other document for the same value or restriction. Each record carries
`refutationAttempt`.

Comparability follows the standard fixed by the project lead:

- **A - substance-level parameters** (`parameterClass: "substance"`): the
  parameter is a property of the molecule (max dose, contraindication in a
  population, pregnancy threshold, interaction level). Product strength, form
  and route may differ between sources when the record states both contexts
  and why the presentation does not explain the value difference.
- **B - product-specific parameters** (`parameterClass: "product"`): matched
  route, form, strength, phase and population required.
- **C - always invalid**: subset, agreement in context, different parameters,
  different populations or phases, wording strength without a value
  difference.
- **D - omission divergence** (`divergenceType: "omission"`): A explicitly
  states a restriction or an approved indication, and B's complete
  corresponding section (recorded as a span) does not state it at all. This is
  a documentary divergence, **not** a contradiction and **never** evidence
  that the claim is safe: the display text reads "A states X; B is silent".

Authority comes from `packages/services/src/retrieval/authority.ts`
(read-only): lower wins, 1 = official Algerian (ANPP), 2 = reserved,
3 = foreign institutional (BDPM France, DailyMed), 4 = Algerian
professional/secondary.

Every quote and offset is produced by
`tooling/rules/scripts/build-source-disagreements.ts` from
`record-specs.json` and re-read by
`tooling/rules/scripts/verify-source-disagreements.ts` (exact
`file.slice(start, end) === quote`, front-matter source id and authority level,
`chunkId === artifact_id@start`, declared medicine id, distinct passage pairs,
comparability by parameter class, omission spans and absence, and
`refutationAttempt`).

## Decision table

| ID    | Type          | Medicine             | Claim                                                  | Source A (authority 1)             | Source B (authority 3)               | Retained |
| ----- | ------------- | -------------------- | ------------------------------------------------------ | ---------------------------------- | ------------------------------------ | -------- |
| DA-01 | contradiction | MED001 paracétamol   | max doses per 24 h, child, oral suspension             | ANPP 4 doses                       | DailyMed 5 times                     | ANPP     |
| DA-03 | contradiction | MED001 paracétamol   | hepatotoxic threshold, adult, oral tablet              | ANPP 10 g (5 g at risk)            | DailyMed > 4 000 mg                  | ANPP     |
| DA-04 | contradiction | MED024 métronidazole | pregnancy use, oral 250 mg tablet                      | ANPP may prescribe if needed       | BDPM contraindicated in T1           | ANPP     |
| DA-05 | contradiction | MED024 métronidazole | usual adult dose, oral tablet                          | ANPP 1 to 1.5 g/day                | DailyMed 7.5 mg/kg every 6 h         | ANPP     |
| DA-07 | contradiction | MED003 diclofénac    | maintenance daily dose, RA, oral tablet                | ANPP 75 to 100 mg/day              | DailyMed 150 to 200 mg/day           | ANPP     |
| DA-08 | contradiction | MED003 diclofénac    | pregnancy threshold, oral tablet                       | ANPP contraindicated from 24 weeks | DailyMed avoid from about 30 weeks   | ANPP     |
| DA-09 | contradiction | MED009 célécoxib     | pregnancy stance, oral capsule                         | ANPP contraindicated throughout    | DailyMed risk management 20-30 weeks | ANPP     |
| DA-11 | contradiction | MED008 piroxicam     | pregnancy threshold, rectal suppository / oral capsule | ANPP from 24 weeks                 | DailyMed avoid from about 30 weeks   | ANPP     |
| DA-12 | omission      | MED001 paracétamol   | acute hepatitis contraindication                       | ANPP states it                     | BDPM 4.3 span is silent              | ANPP     |
| DA-13 | omission      | MED009 célécoxib     | pregnancy without contraception is contraindicated     | ANPP states it                     | DailyMed 4.3 span is silent          | ANPP     |
| DA-14 | omission      | MED024 métronidazole | tablet contraindicated under 6 years                   | ANPP states it                     | BDPM 4.3 span is silent              | ANPP     |

All eleven retain ANPP (authority 1) over BDPM or DailyMed (authority 3). The
precedence rule is applied mechanically; it is not a clinical judgement that
ANPP is right.

Record ids are stable across review rounds. DA-02, DA-06 and DA-10 do not
exist: blind audits rejected them (subset; false combination context;
route-explained pregnancy threshold) and they were removed rather than reused.
DA-05 and DA-07 are labelled `other` (usual adult dose, maintenance daily
dose), not `max_dose`, because their values are ranges, not maxima.

## Verifier output

`bun tooling/rules/scripts/verify-source-disagreements.ts` originally printed the
following when the local corpus matched the annotations (exit code 0):

```text
source-disagreement record: PASS_PENDING_PHARMACIST_REVIEW
dataset source-disagreements-v1 review_status machine_annotated_pending_pharmacist_review
records 11/10 distinct medicine/section pairs 11/10
claim types contraindication=7 max_dose=1 other=3
retained by higher authority 11, by documented override 0
evidence quotes verified 22
note: the machine-assisted annotations are valid, but a pharmacist has not reviewed them; this is not a pharmacist PASS
note: every recorded quote was re-read from its corpus file: offsets, source id, authority level, chunk id and medicine id are checked
pending pharmacist review: the machine-assisted record is valid, but no pharmacist has reviewed it.
```

The cleaning corpus is a generated, gitignored artifact, so re-running the verifier
against a regenerated tree can report quote/offset mismatches even though the annotations
are unchanged; the recorded output above is the run made against the matching corpus.
The annotations remain machine-assisted. The `pending pharmacist review` lines in
that recorded output are the verifier's own verdict strings, preserved verbatim;
clinical sign-off is not pursued in this submission.

The rules test suite (`bun test tooling/rules/scripts/verify-source-disagreements.test.ts`)
runs 29 tests: the committed record is re-verified against the corpus, and
negative tests cover a tampered quote, a wrong authority level, an ungrounded
value, a claimed pharmacist role, a duplicated passage pair, a comparability
mismatch without an equivalence note, a product-level record that a note cannot
relax, a missing refutation attempt, a quote contained in the other, an omitted
text that is present in B's section, and omission fields on a contradiction.

## Omission records: rule D

For DA-12 to DA-14 the source A quote states a restriction, and source B's
complete corresponding section is recorded as a span with its exact offsets;
the omitted concept is searched inside that whole span, case- and
diacritic-insensitively, and is absent. The display text is "A states X; B is
silent". This is a documentation divergence: it does **not** mean B found the
claim safe, and no lower-risk conclusion is drawn. It exists because a
pharmacist reconciling the sources needs to see that one official document is
silent where another is explicit.

## Limits

- Machine-assisted only; no pharmacist has judged which source is clinically
  correct. The record is pending review, not reviewed.
- Omission records (DA-12 to DA-14) are not contradictions and are not
  evidence of safety; they are counted separately from the eight
  contradictions.
- The verifier's comparability check is structural: it validates the recorded
  context fields, the note, quote containment and omission spans, but the
  corpus front matter has no structured route or population, so it cannot
  re-derive them. The blind audits check those against the documents.
- DA-05 compares a fixed daily dose with a weight-based regimen; the 70 kg
  conversion is in the rationale.
- DA-09 is a stance difference (absolute contraindication vs risk
  management), labelled as such.
- The corpus is gitignored (`tooling/cleaning-lab/output`): regenerate it with
  `python run.py` in `tooling/cleaning-lab` before running the verifier.
  `tooling/rules` has no `package.json`, so the test command above is the gate.
- Offsets are JavaScript string indices (UTF-16 code units) into the file read
  as UTF-8; `file.slice(start, end)` reproduces each quote exactly.
