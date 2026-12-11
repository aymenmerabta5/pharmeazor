# Revue d'ordonnance (prescription review)

Optional extension of the brief, delivered at the agent level for **fictional
or de-identified prescription text**. It is a documentation aid, not a
prescription: it never validates, corrects, completes or re-writes an
ordonnance, and it never says a combination is safe.

## What it does

One agent tool, `review_prescription`, runs a bounded three-stage pipeline:

1. **Intake** - `parsePrescription` reads the pasted text line by line. It
   ignores letterhead, patient and duration lines, strips list markers, keeps
   the strength and the administration instruction for display, and rejects
   the text when it exceeds a bound.
2. **Recognition** - every mention goes through `resolveMedicineName`
   (`packages/modules/src/retrieval/kg/name-resolution.ts`) against the
   register rows returned for that line. Fuzzy matching is disabled: a
   prescription is not a search box, so a mistyped name is `not_found`, never
   guessed into a medicine. A bounded register page also needs confirmation:
   its mentions stay `truncated` and no pair is checked for them. `ambiguous`
   and `not_found` stay visible with their candidates (brand, dosage, form,
   registration number) and no pair is checked for them.
3. **Pairwise interaction check** - every unordered pair of resolved mentions
   is looked up in the ANSM Thesaurus through the existing interaction service
   port (`packages/services/src/retrieval/interactions.ts`), wired in the agent
   tool to the same signed internal route as `check_interaction`. Each pair is
   `checked`, `skipped` (with a reason) or `failed` (with the error).

Each alert carries the ANSM level name and rank, every severity label, the
exact Thesaurus passage (`riskText`, verbatim), its source PDF page(s), the
source id and URL, the edition, and the register medicine ids. An empty
Thesaurus answer is returned as `noListedInteraction` together with the absence
notice - never as a clearance. A failed lookup is unknown, not clear.

## Bounds

| Bound                     | Value | Why                                               |
| ------------------------- | ----- | ------------------------------------------------- |
| Characters                | 4000  | a pasted list, not a document                     |
| Lines                     | 60    | same                                              |
| Medicine lines per review | 8     | the pairwise loop is quadratic (at most 28 pairs) |
| Name length               | 128   | the register route matches short names            |
| Candidates per mention    | 8     | enough to show ambiguity, bounded for the prompt  |

A text that exceeds a bound is rejected with a named issue and nothing is
resolved or checked.

## Re-importing the Thesaurus (with pages)

`thesaurus.py` already records the source PDF page(s) of every pair. The pages
now survive the whole path: `source_pages` on `retrieval_interactions`, the
Postgres adapter, the interaction service contract, the wire contract, the
evidence projection and the interaction alerts on web and mobile.

To regenerate and re-import:

```bash
python tooling/cleaning-lab/thesaurus.py \
  --referential <thesaurus.pdf> --class-index <index-classes.pdf> \
  --substance-index <index-substances.pdf> \
  --out tooling/cleaning-lab/output/structured/thesaurus
bun run retrieval:ensure-schema          # idempotent; adds source_pages if missing
bun run retrieval:import-interactions -- --prune
```

`retrieval:ensure-schema` is the canonical migration path for the retrieval
tables (they are outside the generator-owned Drizzle registry), and the
importer upserts `source_pages` with the rest of the row. Without a live
database the mapping is proven by `packages/api/tests/import-interactions-pages.test.ts`
over a parsed fixture.

## What is verified

All of the following were run in this checkout on 2026-12-11:

- `packages/modules`: `bun test` - full suite passes, **462 pass, 0 fail** at
  the last run on 2026-12-11 (the count grows with concurrent work), including
  17 prescription tests (`prescription-parse.test.ts`,
  `prescription-review.test.ts`): a three-medicine fictional fixture with a
  fake interaction table, ambiguity with two candidate forms, an empty
  interaction answer, a failed lookup, repeated medicine and repeated pair,
  truncation, out-of-scope text, header-prefix safety, and the intake bounds
  (characters, lines, medicines).
- `apps/harness`: `bun test` - **178 pass, 0 fail**, including 7 prescription
  tool tests (`prescription-tool.test.ts`): both internal routes faked by path,
  one register lookup per distinct name, one interaction lookup per pair, no
  lookup for an ambiguous line or a rejected text, unauthenticated refusal, and
  the instructions section.
- `tooling/cleaning-lab`: `python -m unittest discover -s tooling/cleaning-lab/tests -p "test_thesaurus.py"` -
  **11 pass**, including the page assertion (pytest is not installed here;
  unittest is the runner).
- `packages/services`: `bun test` - **170 pass, 0 fail**.
- `packages/api`: `bun test` - **386 pass, 0 fail**.
- `apps/web`: `bun test tests` - **170 pass, 0 fail**. `apps/mobile`:
  **60 pass, 0 fail**.
- `bun run typecheck` and `bun run lint` in `packages/contracts`,
  `packages/services`, `packages/api`, `packages/modules`,
  `packages/database`, `apps/harness`, `apps/web` and `apps/mobile`: clean.
- `bunx eve info --json`: `review_prescription` is discovered; no diagnostics.
- `bun run format:check` in `packages/contracts`, `packages/modules`,
  `packages/database`, `packages/services`, `apps/harness`, `apps/web` and
  `apps/mobile`: clean.

No database, Docker daemon, embedding server or model was needed: the tests
fake the two routes and the review is deterministic.

## What still needs a live DB / model

- **Runtime behaviour against real data.** Docker is not running in this
  environment, so the register route, the Thesaurus table and the signed
  internal transport were exercised only through fakes. A live run needs
  PostgreSQL with the register and interaction rows.
- **Thesaurus page numbers at runtime.** The pages are persisted, projected and
  rendered in the interaction alerts (web and mobile), but the importer was not
  run against a database here and the components were verified through the
  agent-UI spec tests, not a browser render. The re-import path above is the
  remaining operational step.
- **Combination products.** A register DCI such as `AMOXICILLINE + ACIDE
  CLAVULANIQUE` is passed to the Thesaurus as one name; it will usually match
  nothing and is reported as an absence, never as safety. Splitting a
  combination into components would multiply the pair budget and needs a
  design decision.
- **Eve eval / demo transcript.** No recorded model run of the tool exists in
  this change; the tool is wired and unit-tested, not demonstrated in a live
  conversation.
- **UI.** The review's alerts are mapped onto the existing interaction alert
  surface on web and mobile (`evidence.ts`), including the absence block and
  source pages. There is no dedicated prescription-review screen, and the
  shared evidence cap (3 lookups, 8 rows each) can hide later pairs of a long
  list.

## Files

| Concern                         | Location                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------- |
| Shared contract and bounds      | `packages/contracts/src/prescription.ts`                                                        |
| Intake parser                   | `packages/modules/src/retrieval/prescription/parse.ts`                                          |
| Review use case and ports       | `packages/modules/src/retrieval/prescription/review.ts`                                         |
| Agent tool                      | `apps/harness/agent/tools/review_prescription.ts`                                               |
| Agent registration and guidance | `apps/harness/agent/agent.ts`, `apps/harness/agent/instructions.md`                             |
| Tests                           | `packages/modules/tests/prescription-*.test.ts`, `apps/harness/tests/prescription-tool.test.ts` |

No real patient data is used anywhere: the fixtures are invented prescriptions.
