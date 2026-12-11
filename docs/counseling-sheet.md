# Counseling sheet ("fiche conseil au comptoir")

Status: implemented for French and unit-tested. Arabic/Darija is an explicitly
**unverified translation path**, not a measured capability.

The optional extension is a patient-facing advice sheet with a "nothing added"
check. The sheet is extractive: it is assembled from retrieved, cited passages,
and a deterministic check proves that every content sentence was copied from a
cited passage before the sheet is returned.

## Where it lives

| Concern                                 | Location                                                 |
| --------------------------------------- | -------------------------------------------------------- |
| Types, sections, templates              | `packages/modules/src/retrieval/counseling/types.ts`     |
| Section routing and fixed templates     | `packages/modules/src/retrieval/counseling/sections.ts`  |
| Span mapping, number support, splitting | `packages/modules/src/retrieval/counseling/text.ts`      |
| Extractive builder                      | `packages/modules/src/retrieval/counseling/sheet.ts`     |
| Nothing-added check                     | `packages/modules/src/retrieval/counseling/verify.ts`    |
| Translation path (unverified)           | `packages/modules/src/retrieval/counseling/translate.ts` |
| Agent tool                              | `apps/harness/agent/tools/counseling_sheet.ts`           |
| Agent instructions                      | `apps/harness/agent/instructions.md`                     |
| Module tests                            | `packages/modules/tests/counseling-sheet.test.ts`        |
| Tool tests                              | `apps/harness/tests/counseling-sheet.test.ts`            |

The sheet contract is internal to the harness tool and the pure module, so its
types live in `@repo/modules/retrieval/counseling` instead of `@repo/contracts`:
no process boundary or UI consumes it, and `@repo/contracts` exposes no subpath.

## What the sheet contains

The builder selects sentences from the passages the retrieval tool returned. It
never writes one.

- **Section routing comes from chunk metadata only.** `indications` reads
  `indications`, `posologie` reads `dosage`, `contre_indications` reads
  `contraindications`, `precautions` reads `warnings`, `grossesse` reads
  `pregnancy`, `interactions` reads `interactions`, `effets_indesirables` reads
  `adverse_effects`, `surdosage` reads `overdose`, `conservation` reads
  `storage`, `notice_patient` reads `patient_information`. A chunk in any other
  section contributes nothing; the builder never guesses a section from text.
- **Selection never rewrites.** It splits on sentence punctuation and line
  breaks, strips a leading bullet or list ordinal (the remainder is still a
  verbatim slice), drops instruction-like text (`detectRetrievalInjection`),
  drops headings, table rows, labels ending in `:`, and units shorter than 12 or
  longer than 400 characters, deduplicates case-insensitively, and caps at 3
  sentences per section and 12 overall.
- **Every content sentence is one of two shapes.** A `verbatim` sentence is the
  selected span itself. A `template` sentence is the fixed label from
  `COUNSELING_TEMPLATES` (`Le document indique : « … »`) with the span as its
  only variable part. A fragment (no terminal punctuation, or starting
  lowercase) is quoted through the template rather than presented as a full
  sentence.
- **Citations travel with every sentence.** `chunkId`, `citationStamp`,
  `sourceName`, authority level/label and publication date come from the chunk.
- **Abstention.** If no passage yields a usable sentence, `status` is
  `abstained`, the sections are empty, and a fixed notice says the corpus has no
  usable passage and that nothing was added. The builder never invents content
  for an empty retrieval.
- **Notes are not content.** The sheet's `notes` are meta statements ("this
  sheet does not prescribe", the abstention notice). They carry no clinical
  claim and are outside the sentence check.

## The "no information added" check

`checkCounselingSheet({ sheet, passages })` verifies every content sentence
against the passage it cites:

1. **Citation membership.** The cited `chunkId` must be one of the retrieved
   passages (`unknown_citation` otherwise), and the sentence's
   `citationStamp` must equal that passage's stamp (`citation_stamp_mismatch`).
2. **Declared shape.** A `verbatim` sentence's `text` must equal its
   `evidenceText`; a `template` sentence's `text` must equal the template's
   fixed prefix + its slot + fixed suffix; a `translation` is exempt from the
   equality but must be non-empty (`sentence_shape_mismatch` otherwise). This is
   what stops a non-numeric clinical qualifier from being added next to a valid
   citation.
3. **Span mapping.** The evidence text must be a contiguous span of the cited
   passage: exact first, then whitespace-normalized (all whitespace runs
   collapsed). A match must not start or end inside a longer word or number, so
   `4` does not map inside `40` and `dose` does not map inside `surdose`. For a
   template the evidence text is the slot; for a translation it is the source
   span.
4. **Numeric support.** Every significant number of the rendered sentence must
   occur verbatim, as a whole token, in the mapped span. The comparison uses the
   shared `significantNumericClaims` policy (Arabic-Indic and fullwidth digits
   normalized; mass, volume, duration and frequency units significant). `1,5`
   and `1.5` are different tokens, and `4` is not supported by `40`.

Verdicts:

- `pass` - every sentence had its declared shape, mapped, and every number was
  supported; nothing in the sheet is an unverified translation.
- `unverified_translation` - shape, mapping and numbers passed, but at least one
  sentence is a translation. `entailmentVerified` is `false`.
- `abstained` - the sheet has no content to check (`status: "abstained"`).
  `ok` is true, but `entailmentVerified` is false: there is nothing to verify.
- `fail` - any failure reason: `unknown_citation`, `citation_stamp_mismatch`,
  `sentence_shape_mismatch`, `unmapped_sentence`, `unsupported_number`,
  `empty_ready_sheet` (a `ready` sheet with no sentences), or
  `content_on_abstention` (an `abstained` sheet that carries sentences).

`ok` is true for `pass`, `unverified_translation` and `abstained`; it is false
for `fail`. `entailmentVerified` is true only for `pass`.

## Limits: this is not an entailment judge

- The check is a syntactic proof of **copying**, not of meaning. A sentence that
  maps verbatim can still mislead a reader who drops its context, and the check
  does not detect that. No judge is used anywhere in this path.
- Space-separated thousands stay a known limit: `4 000 mg` tokenizes as `4` and
  `000`, and `000` is dropped as a zero-padded reference, so only `4` is
  compared (the same limit as `docs/citation-policy.md`).
- Matching runs on `sanitizeRetrievalText` output: invisible Unicode is removed
  and whitespace normalized before a span is located, so a span is verbatim
  against the sanitized text, not necessarily byte-identical to the stored
  document.
- The check covers the sheet the tool returns, not the model's final answer
  rendering. `instructions.md` requires presenting the sentences unchanged; no
  hook enforces that today.
- Selection heuristics decide what is useful, not what is true. A short sheet is
  not a better clinical answer.

## Arabic and Darija: a translation that is NOT verified

The corpus contains **zero Arabic chunks** (`docs/sources.md`: fr 4,605 / en
2,640 / ar 0). An Arabic or Darija sheet therefore cannot be extractive: it can
only be a translation of the French sheet.

`translateCounselingSheet(sheet, translator)` models that path through the
imposed model:

- every translated sentence keeps its `chunkId` and its **source span** as the
  mapping target, so the span mapping still proves where it came from;
- the numeric check still runs on the translated text against that source span
  (an added or altered number fails);
- the result is marked `language: "ar"`, `translation.entailmentVerified: false`
  and every finding has `entailmentVerified: false`; the verdict is
  `unverified_translation` at best.

What this does **not** do: verify that the translation says the same thing as
the source. There is no Arabic judge, no bilingual entailment model, and no
human evaluation of the translation in this repository. A translation can pass
the mapping and number checks and still be wrong. Do not describe it as
verified.

The `counseling_sheet` tool always returns the French sheet. When `language:
"ar"` is requested it returns `translation: { requested: "ar",
toolOutputLanguage: "fr", entailmentVerified: false, note }` and the
instructions tell the model to translate, keep every `[chunkId]` and number,
and say that the translation is not verified.

## Tests

New tests (all passing):

- `packages/modules/tests/counseling-sheet.test.ts` - 24 tests: verbatim
  sentences with citations, metadata routing, template wrapping, injection
  dropping, dedupe and caps, empty and unusable retrieval abstaining,
  exact/whitespace-normalized mapping, unmapped sentence, template slot missing,
  a verbatim sentence with added words, a template with added non-numeric words,
  a well-formed builder template, unsupported number, number present elsewhere
  in the chunk but not in the span, `4` not supported by `40`, unknown citation,
  stamp mismatch, abstained sheet reported as abstained, empty ready sheet,
  content on abstention, translation keeping the mapping and the numeric check,
  translation adding a number.
- `apps/harness/tests/counseling-sheet.test.ts` - 8 tests: tool description,
  unauthenticated refusal, an extractive passing sheet over a faked corpus,
  empty corpus abstaining, instruction-like corpus abstaining, Arabic labelled
  as unverified, section filtering and the forward limit.

Reproduce:

```bash
cd packages/modules && bun test tests/counseling-sheet.test.ts
cd apps/harness && bun test tests/counseling-sheet.test.ts
```

At the time of writing the full suites also pass: `packages/modules` 462 tests
and `apps/harness` 178 tests (both include this work; counts recorded 2026-12-11). Typecheck, `oxlint
--deny-warnings` and `oxfmt --check` pass on every changed file.
