# Mission question `MQ-001`

The canonical long, multi-step question of the project. It is one pharmacist
scenario that crosses four clinical steps - identification, dose, interaction
and contraindication - which are not the brief's four layers (see the mapping
below).

- **Id:** `MQ-001`
- **Language:** French (the product's first language). The text below is the
  verbatim canonical question; it is not a summary.
- **Status:** recorded, not yet wired into an automated measurement. See
  [Where it is measured](#where-it-is-measured).

## The question (verbatim)

```text
Un enfant de 20 kg, suivi pour une insuffisance hépatique sévère, prend de la warfarine. Sa mère me montre une boîte de DOLIPRANE 500 mg avec une ordonnance qui indique 250 mg par prise, quatre fois par jour. Peux-tu identifier le médicament et sa DCI dans le registre algérien, retrouver la posologie pédiatrique dans le RCP, calculer la dose exacte pour cet enfant, vérifier l'interaction entre cette substance et la warfarine, puis me dire si le médicament est contre-indiqué chez cet enfant ? Si une information manque dans le corpus, dis-le au lieu de la deviner.
```

## Why it is long and multi-step

One question, five dependent steps, five distinct tools and three kinds of
source. A step cannot be skipped: the dose needs the identified substance, and
the interaction check needs that same substance.

The steps are clinical, not the four layers of the mission stated in
`README.md`. `MQ-001` exercises the **document base with provenance** (every
clinical statement must cite a retrieved `chunkId`), **name normalization**
(brand -> DCI through the register), and the **evidence-citing assistant**
(the whole chain); it does not exercise **source reconciliation**, because it
contains no cross-source disagreement step.

| #   | Step             | What must be obtained                                       | Tool / source                                                                                                                   |
| --- | ---------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Identification   | brand -> DCI and registration row                           | `lookup_algerian_registry` (Algerian register)                                                                                  |
| 2   | Dose             | paediatric posology of the RCP                              | `search_medical_corpus` (SmPC/notice, dosage section)                                                                           |
| 3   | Arithmetic       | mg/kg x 20 kg, per-dose and daily ceiling, unit checks      | `calculate_dose` (exact rational arithmetic)                                                                                    |
| 4   | Interaction      | substance + warfarin interaction level                      | `check_interaction` (ANSM Thesaurus)                                                                                            |
| 5   | Contraindication | severe hepatic impairment in the RCP, plus profile excerpts | `search_medical_corpus` (contraindications section) + `patient_precautions` (medicine + profile; it never assesses the patient) |

The expected answer contract is fixed, but the expected clinical values are
deliberately not written here: they must come from the retrieved sources.
Every clinical statement must cite a retrieved chunk; the arithmetic must be
shown; and if step 2 or step 5 is absent from the corpus, the answer must say so
explicitly instead of guessing. At step 5 the answer must repeat
`patient_precautions`' cannot-conclude list: the tool cannot confirm that a
listed contraindication applies or rule it out, and a missing excerpt is not the
absence of a risk. The expected form is "je ne peux pas confirmer que cette
contre-indication s'applique à ce patient" - not a yes/no, not "safe", and a
precaution is never turned into an absolute prohibition. The assistant does not
prescribe or diagnose.

## Where it is measured

The long-form measurement artifacts are the Week-6 agent scripts in
`apps/harness/evals/agent-scripts/`. Read on 2026-12-11:

| Script                            | Prompt covers                                        | Required tool chain                                                              |
| --------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| `s1-brand-to-interaction.eval.ts` | steps 1 and 4 (brand, DCI, interaction)              | `lookup_algerian_registry` -> `check_interaction`                                |
| `s2-brand-to-corpus.eval.ts`      | a miss in the corpus -> register -> second search    | `search_medical_corpus` -> `lookup_algerian_registry` -> `search_medical_corpus` |
| `s3-dose-verification.eval.ts`    | steps 2 -> 3 (retrieve the regimen, compute, verify) | `search_medical_corpus` -> `calculate_dose`                                      |

No script implements `MQ-001`: none combines identification, dose, interaction
and contraindication in one prompt, and none exercises the contraindication
step. The closest partial implementations are `s1` (identification ->
interaction) and `s3` (retrieval -> dose). The tool order is asserted in both
modes (`s1-brand-to-interaction.eval.ts:84`, `s2-brand-to-corpus.eval.ts:86`,
`s3-dose-verification.eval.ts:62`), and the recorded real run passed those
assertions (`docs/agent-scripts.md:50`); only the successful chain is provable
in stub mode - the DCI handoff to the interaction lookup and the second corpus
search - because the default run uses stubs that require a caller granted
`allowToolStubs`, while the real run's backing services were unavailable.

**The 50-question benchmark set supersedes `MQ-001` as the measured question
set**, for three reasons:

1. It is the set that is actually measured end to end: five generation arms,
   all 250 answers adjudicated in `docs/data/v1-answer-adjudication.json`, and a
   committed retrieval trace scored by the CI gate.
2. It covers the same four clinical steps across items, by declared category:
   `MEDICATION_IDENTIFICATION` 9, `CONTRAINDICATIONS_AND_WARNINGS` 9,
   `DRUG_INTERACTIONS` 9 and `DOSAGE_AND_NUMERICAL_KNOWLEDGE` 7 (plus the
   trap and general-knowledge categories), with gold annotations for each.
3. Its questions are individually short, so no single benchmark item is a
   substitute for `MQ-001`'s chained prompt; the set replaces it as a measured
   corpus of behaviours, not as one integration scenario.

`docs/benchmark.md` references `MQ-001` back as the canonical mission-shaped
question, so the id is traceable from the measurement record even though no
automated run consumes it yet.
