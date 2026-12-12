# Citation and numeric policy

Status: implemented in code, unit-tested. The 10-question audit below is
AI-assisted annotation validated deterministically; no model answered it (see
[Audit method](#audit-method)).

This is the answer-integrity contract for every corpus answer. A prompt is not
a boundary: the rules below are checked on the finished text, and the same
finding is shown to the reader who is looking at the answer.

## Rules

1. **Citation membership.** A cited chunk id must be one the retrieval tool
   returned in this turn. A corpus-shaped id that was never retrieved is a hard
   failure, and so is a citation in an answer whose turn retrieved nothing.
   Implemented by `validateCitations` in
   `packages/contracts/src/retrieval-citation.ts`.
2. **Citation required on an evidence turn.** When passages were retrieved and
   the answer is not an explicit abstention, at least one citation is
   required. An explicit abstention is a marker phrase (`ne contient pas`,
   `cannot find`, `لم أجد`, …), no citation, and no significant number the
   question or a deterministic tool did not already ground. Implemented by
   `isExplicitAbstention` in `apps/harness/agent/lib/grounding-decision.ts`.
3. **Numbers are scoped to the cited passages.** A number in the answer must
   appear in a passage the answer cites (or in the user's question, the dose
   tool's result, or the validated graph answer). A number that only an
   uncited retrieved passage states is rejected, and reported as a
   `unionOnlyNumbers` diagnostic. The question's numbers come only from
   user-origin deliveries: the corrective message quotes the offending numbers
   back, and those quotes never become grounded. Implemented by
   `evaluateGrounding` and `questionNumbersFrom`.
4. **Significant numbers.** A number is significant when it has two or more
   digits, a decimal part, or a clinical unit. Units include mass, volume and
   the regimen words `heure(s)`, `jour(s)` and `fois`, so `4 heures`,
   `3 jours` and `2 fois par jour` are claims while a bare `3` in prose is not.
   Implemented in `packages/contracts/src/retrieval-numeric.ts`.
5. **Reference tokens are not quantities.** Digits inside a corpus id, an ATC
   code (`C08 CA01`) or a zero-padded reference (`002`) are ignored on both
   sides of the comparison.
6. **One corrective continuation, then block.** A failing answer gets exactly
   one corrective turn. If that turn still has an out-of-set citation, an
   unsupported number, or no citation where one is required, the decision is
   `blocked`: the hook logs it as an error, never continues again, and the
   answer is never marked verified.
7. **The reader sees the same finding.** The evidence projection
   (`packages/contracts/src/agent-evidence.ts`) feeds the destructive
   grounding alert in the web and mobile answer panels, including the safety
   blocks that survive a fallback from the structured answer spec.

## What "block" means

The Eve hook API can only `ctx.continue()` a finished turn; it cannot retract a
reply that has already settled. "Blocked" therefore means: no second
continuation, an error-level record, `ok: false`, and the destructive grounding
alert on the answer in the reader's panel. The answer is shown with its defect,
never as a verified fact. This limit is deliberate and is not papered over.

## Abstention and the imposed format

An abstention is exempt from the **citation** rule, not from the four-part
format. `instructions.md` requires an abstention to still use (a) the corpus
does not answer, (b) what was searched, (c) no passage, (d) the limit. So a
formatted abstention is `ok: true`, while a bare sentence such as
`Je ne trouve pas cette information.` is `ok: false` with `missingParts`
`["a","b","c","d"]` - it is corrected for its missing parts and never for a
missing citation. Both outcomes are asserted in
`apps/harness/tests/grounding-decision.test.ts`.

## Known limits

- Space-separated thousands (`4 000 mg`) tokenize as `4` and `000`; `000` is
  dropped as a zero-padded reference. The value is still checked digit by
  digit against the passage, but it is not compared as the number 4000.
- Abstention detection is textual and conservative, not a semantic judge. It
  never fires when the answer cites a chunk or states an ungrounded number.
- A number stated bare in a cited passage can ground a unit-bearing answer
  claim (bare-value laundering): the unit check is strict only when the
  evidence itself carries dimensions.
- The always-on numeric check may block a non-clinical year or date that
  appears in neither the question nor the evidence, and the stamp check is an
  exact-substring match, so formatting drift is repaired by the corrective
  turn rather than accepted.
- The hook validates the reply text; it does not rewrite it.
- The reader projection in `apps/web/src/features/agent/evidence.ts` and its
  mobile twin see only the retrieval, register and interaction outputs, not
  the harness-only dose/reasoning numbers. A number computed by
  `calculate_dose` (and accepted by the hook) can therefore be shown as
  unsupported in the reader alert. This is a pre-existing conservative false
  positive: the alert errs toward warning, and fixing it needs a change
  outside WP3's files.
- Row 8 of the audit was rebased from Q-CAW-004 to Q-CAW-001 in fix round 1:
  the only committed chunk for Q-CAW-004 starts mid-sentence
  (`rénale sévère constitue une contre-indication.`) and cannot prove a claim
  that names the medicine. Q-CAW-001's chunk carries the full sentences.

## Audit method

Ten real questions from the committed 50-question set
(`packages/benchmark/data/v1/questions.jsonl`) were paired with passages from
the committed V1 chunk snapshot
(`packages/benchmark/data/v2/v1-gold-chunks.json`). For each row an answer claim
was written **only** from the cited passage, and the verbatim quote that proves
it was copied from that passage. The rows are AI-assisted annotations, not
model answers: this checkout has no running database or model. Each row is
machine-checked by `10-question citation audit` in
`packages/modules/tests/retrieval-citation.test.ts`, which asserts that the
quote is verbatim in the committed artifact, that every cited id resolves, and
that every significant number in the answer appears in the cited quote.

Reproduce:

```bash
cd packages/modules && bun test tests/retrieval-citation.test.ts
```

The chunk ids are the V1 legacy ids the benchmark and the stored citations use;
the current chunker is a separate `chunk-identity-v2` profile.

## The 10-question audit

| #   | Question (id, language)                                                                                                                                         | Answer claim                                                                                                                                                                                             | Cited chunk id                                                                                             | Verbatim quote proving it                                                                                                                                                                                                                                                                                                                                                     | Verdict        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | Q-MID-004 (fr): Quelles sont les deux substances actives d'AMOCLAN BID 875 mg/125 mg ?                                                                          | AMOCLAN BID est enregistré en comprimé pelliculé au dosage de 875MG/125MG.                                                                                                                               | `MED014__SRC_PHARMNET_CATALOG__NOMENCLATURE#nomenclature_registered-0#0`                                   | `- **AMOCLAN BID** - DCI: AMOXICILLINE TRIHYDRAT2E/ACIDE CLAVULANIQUE POTASSIQUE · Forme: COMPRIME PELLICULE · Dosage: 875MG/125MG`                                                                                                                                                                                                                                           | PASS           |
| 2   | Q-DNK-005 (fr): Quelle est la dose quotidienne totale maximale d'ibuprofène mentionnée dans l'étiquette DailyMed ?                                              | La dose quotidienne totale d'ibuprofène ne doit pas dépasser 3200 mg.                                                                                                                                    | `MED002__SRC_DAILYMED__DOC001__label#dosage-0#0`                                                           | `Do not exceed 3200 mg total daily dose.`                                                                                                                                                                                                                                                                                                                                     | PASS           |
| 3   | Q-DNK-002 (fr): Quelle est la posologie adulte de clarithromycine dans la pharyngite et l'amygdalite non compliquées ?                                          | Dans la pharyngite/amygdalite, la posologie adulte de clarithromycine est de 250 mg.                                                                                                                     | `MED019__SRC_DAILYMED__DOC001__label#dosage-0#0`                                                           | `Pharyngitis/Tonsillitis 250 mg`                                                                                                                                                                                                                                                                                                                                              | PASS           |
| 4   | Q-CAW-002 (fr): Quelles sont les principales contre-indications des inhibiteurs de l'enzyme de conversion (IEC) ?                                               | Après l'association sacubitril/valsartan, l'énalapril ne doit pas débuter moins de 36 heures après la dernière dose.                                                                                     | `MED031__SRC_BDPM_FR__DOC001__rcp#indications-0#2`                                                         | `ENALAPRIL ACCORD ne doit pas débuter moins de 36 heures après la dernière dose de l'association sacubitril/valsartan`                                                                                                                                                                                                                                                        | PASS           |
| 5   | Q-DRI-002 (fr): Quel effet décrit l'étiquette du diclofénac lorsqu'un AINS est associé à un IEC ou à un antagoniste des récepteurs de l'angiotensine II ?       | Chez les patients âgés ou déplétés en volume, l'association d'un AINS avec un IEC ou un ARA II peut entraîner une détérioration de la fonction rénale, y compris une insuffisance rénale aiguë possible. | `MED003__SRC_DAILYMED__DOC002__label#interactions-1#1`                                                     | `In patients who are elderly, volume-depleted (including those on diuretic therapy), or have renal impairment, coadministration of an NSAID with ACE inhibitors or ARBs may result in deterioration of renal function, including possible acute renal failure.`                                                                                                               | PASS           |
| 6   | Q-DNK-001 (fr): Quelle est la dose maximale journalière recommandée de paracétamol chez l'adulte en bonne santé, en l'absence de facteurs de risque hépatique ? | La dose quotidienne maximale est de 4 000 mg (4 comprimés), avec un intervalle minimum de 4 heures entre les prises.                                                                                     | `MED001__SRC_ANPP_RCP__DOC005__smpc#indications-0#0`                                                       | `L'intervalle minimum entre les prises est de 4 heures et la dose quotidienne maximale est de 4 000 mg (4 comprimés).`                                                                                                                                                                                                                                                        | PASS           |
| 7   | Q-DRI-003 (fr): Pourquoi l'association de la clarithromycine avec la simvastatine est-elle contre-indiquée ?                                                    | L'association de clarithromycine avec la lovastatine ou la simvastatine est contre-indiquée, car elle augmente le risque de myopathie, y compris de rhabdomyolyse.                                       | `MED019__SRC_BDPM_FR__DOC001__rcp#denomination-0#6`                                                        | `de clarithromycine et de lovastatine ou de simvastatine est contre-indiquée (voir rubrique 4.3). Leur métabolisme étant inhibé par la clarithromycine, ces produits sont susceptibles de voir leurs concentrations plasmatiques fortement augmentées, augmentant ainsi le risque de myopathie, y compris de rhabdomyolyse.`                                                  | PASS           |
| 8   | Q-CAW-001 (fr): Quelles sont les contre-indications absolues de l'ibuprofène ?                                                                                  | L'ibuprofène est contre-indiqué en cas d'insuffisance rénale sévère (voir rubrique 4.4) ; la prise de comprimé ou de gélule est aussi contre-indiquée chez l'enfant de moins de 6 ans.                   | `MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0`                                                         | `- insuffisance rénale sévère (voir rubrique 4.4) ;` / `La prise de comprimé ou de gélule est contre-indiquée chez l'enfant de moins de 6 ans car elle peut entraîner une fausse route.`                                                                                                                                                                                      | PASS           |
| 9   | Q-GMK-001 (fr): À quelle classe thérapeutique appartient l'amlodipine et quelle est son indication principale ?                                                 | L'amlodipine est un inhibiteur calcique sélectif à prédominance vasculaire (code ATC C08 CA01).                                                                                                          | `MED027__SRC_ANPP_RCP__DOC002__smpc#pharmacodynamics-0#0`                                                  | `Classe pharmacothérapeutique : inhibiteur calcique sélectif à principalement effet vasculaire, code ATC : C08 CA01.`                                                                                                                                                                                                                                                         | PASS           |
| 10  | Q-MID-006 (en): Which active substances does the amoxicillin-clavulanate combination contain, and what is it indicated for?                                     | Amoxicillin/clavulanate tablets contain 250 mg of amoxicillin and 125 mg of clavulanic acid, and are indicated for adults weighing at least 40 kg.                                                       | `MED014__SRC_DAILYMED__DOC003__label#dosage-1#0` and `MED014__SRC_DAILYMED__DOC003__label#indications-0#0` | `250 mg/125 mg: White to off-white, oval shaped, film-coated tablets, debossed with 'A' on one side and '63' on the other side, contains 250 mg of amoxicillin USP (as amoxicillin trihydrate) and 125 mg of clavulanic acid as the potassium salt.` / `Amoxicillin and Clavulanate Potassium Tablets: adults and pediatric patients weighing greater than or equal to 40 kg` | PASS after fix |

### Row 10: the caught failure

The first version of row 10 cited only the dosage passage but also stated
`40 kg`, which only the indications passage carries:

```text
Amoxicillin/clavulanate tablets contain 250 mg of amoxicillin and 125 mg of
clavulanic acid, and are indicated for adults weighing at least 40 kg.
[MED014__SRC_DAILYMED__DOC003__label#dosage-1#0]
```

The union of every retrieved passage accepted it, because the indications
passage was also retrieved. The cited-passage rule rejects it (`40` is not in
the cited passage). The fix is the row above: cite both passages.
