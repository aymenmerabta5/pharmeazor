# Register-name resolution — 51 names, measured

- **Status:** measured on 2026-12-09 against the pinned `d13453fd...` registry artifact. The resolver passes every fixture check: verdict, top-1, exact set, ambiguity flagging, and equivalence. The fixture is source-derived but not pharmacist-reviewed.
- **Scope:** the deterministic name resolver in `packages/modules/src/retrieval/kg/name-resolution.ts`, its equivalence groups, and a naive baseline.
- **Not in scope:** the production Neo4j entity resolver, the scored 12-scenario reasoning bundle, or a live-model run.

## 1. What the course asks for, and what this measures

The requirement is to link a brand name, its DCI, its ATC code, spelling variants, and typos; to find products with the same substance, the same dosage, and the same form; to evaluate at least 40 names entered in different ways with measured results; and to flag ambiguous cases instead of silently resolving them.

This evaluation answers each clause with a committed fixture and a measured run:

| Requirement                           | Where it is measured                                            |
| ------------------------------------- | --------------------------------------------------------------- |
| Brand name, with strength and form    | `brand_exact` (8), `brand_variant` (5), `brand_understated` (4) |
| DCI, including salts and combinations | `dci_exact` (5), `dci_salt` (4), `dossier_combination` (3)      |
| ATC code                              | `atc_code` (4)                                                  |
| Registration identifier               | `registration` (4)                                              |
| Spelling variants and typos           | `brand_variant` (5), `typo` (5)                                 |
| Ambiguous cases are flagged           | `ambiguous_conflict` (5), `not_found` (4)                       |
| Same substance + dosage + form        | `equivalence.json`, 12 sampled products                         |
| At least 40 names entered differently | 51 cases in `names.jsonl`                                       |

## 2. Fixture

`tooling/rules/eval/names/` holds the committed fixture:

- `names.jsonl` — 51 cases. Each row records the raw query as a user would type it, the register lookup that defines the answer, the expected verdict, the expected ids, and a note.
- `equivalence.json` — 12 products with the exhaustive set of products sharing base substance, dosage, and form.
- `manifest.json` — artifact build id and SHA-256, dataset and equivalence hashes, resolver version, top-k and candidate settings, thresholds, and the review status.
- `results/names-2026-12-09.{json,md}` — the measured run.

The expected ids are derived from register fields by `generate-register-names.ts` and re-derived independently by `verify-register-names.ts`. Neither script imports the resolver under test. `bun run names:verify` checks identity, hashes, ids, verdicts, group labels, and equivalence closures without writing anything.

`manifest.json` carries `review_status: "pending_human_spot_check"`. The fixture is a source-derived oracle, not a pharmacist relevance judgement. A pharmacist should review the 51 queries and the 12 equivalence closures before the numbers are treated as a product-quality claim.

## 3. Resolver stages

`resolveMedicineName` runs a staged search over `NameIndexEntry[]`. The first stage that yields a match ends the search, so a typo never competes with an exact name.

1. Canonical id.
2. ATC code.
3. Registration number.
4. Exact label or alias.
5. Spelling siblings of an exact substance label — the register repeats a salt with a redundant parenthetical (`PERINDOPRIL ARGININE` / `PERINDOPRIL ARGININE (PERINDOPRIL)`), and both rows are returned.
6. Compact brand key, with trailing form qualifiers stripped.
7. Ingredient key, with salts, hydrates, and `EXPRIME EN` explanations folded to the base substance.
8. Organisation key.
9. Bounded Damerau-Levenshtein fuzzy match, attempted only when no exact stage matched. Rivals at the winning distance decide the verdict; closer rivals further away are returned in `nearMatches` as a risk signal.

`parseNameQuery` removes strength and form fragments before matching, so `IBUMAL 200 mg gélule`, `ibumal 200MG` and `IBUMAL` reach the same brand key, and the strength filter keeps the right presentations.

## 4. Metrics

The worker resolves every case and compares it with the fixture:

- **Verdict accuracy** — `resolved`, `ambiguous`, or `not_found` equals the fixture verdict.
- **Top-1 accuracy** — the first candidate is in the expected set. Reported only when the fixture has at least one expected id.
- **Recall@3** — share of expected ids present in the first three candidates. For a brand with six presentations this saturates at 3/6 by construction; it is reported, not used alone.
- **Precision@3** — share of the first three candidates that are expected. This is the user-facing list metric.
- **Exact-set rate** — the candidate set equals the expected set, for cases where the fixture requires the complete set.
- **Silent resolutions** — the fixture expects `ambiguous` or `not_found` but the resolver returns one winner. The target is zero.
- **False resolutions** — the fixture expects `not_found` but the resolver returns candidates. The target is zero.
- **Ambiguity flag rate** — share of fixture-ambiguous cases returned as `ambiguous`.
- **Typo recovery** — share of typo cases whose first candidate is expected.
- **Conflict flag rate** — share of close-name conflicts returned as ambiguous with only expected candidates.
- **Equivalence P/R/F1** — micro and macro over the 12 sampled groups.

## 5. Exact-fold baseline

The worker also runs a naive baseline on the same artifact: lower-case and accent folding, strength and form words stripped, compact label comparison, structured ATC and registration lookup, no salt folding, no qualifier stripping, no fuzzy matching. It is the "just normalise the string" approach a first implementation would ship.

## 6. Measured result

Artifact build `d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a`, SHA-256 `42a2dd6b9a4479a285b14a210f31d0b324f3cc7b58779786d88c06062a59fbbd`. Index: 1,655 entries (1,034 registered in-scope products, 210 substances, 30 ATC classes, 40 dossiers, 341 organisations).

| Metric              | Resolver | Exact-fold baseline |
| ------------------- | -------: | ------------------: |
| Verdict accuracy    |   100.0% |               72.5% |
| Top-1 accuracy      |   100.0% |               76.6% |
| Recall@3            |    96.1% |               72.6% |
| Precision@3         |    99.3% |               76.6% |
| Exact-set rate      |   100.0% |               74.4% |
| Silent resolutions  |        0 |                   — |
| False resolutions   |        0 |                   — |
| Ambiguity flag rate |   100.0% |                   — |
| Typo recovery       |   100.0% |                   — |
| Conflict flag rate  |   100.0% |                   — |

Latency: median 5.687 ms, p95 8.748 ms, max 11.702 ms over 51 single-run queries (2026-12-09 report; the newer 2026-12-10 run records 6.391 / 11.113 / 13.848 ms). That is a library measurement on one host, not a load test.

Fuzzy matching fired on 10 cases. Five cases returned a near match: `GENTACIN`, `MATADOR 25`, `XAREG`, `DICLOFAZ`, and `CAMOXYL`. `DOLIZRANE`-style distractors were not part of this fixture; the near-match field exists so a caller can surface them.

Per category:

| Category              | Cases | Verdict | Top-1 | Recall@3 | Precision@3 | Exact set |
| --------------------- | ----: | ------: | ----: | -------: | ----------: | --------: |
| `ambiguous_conflict`  |     5 |    100% |  100% |    87.0% |        100% |      100% |
| `atc_code`            |     4 |    100% |  100% |     100% |        100% |      100% |
| `brand_exact`         |     8 |    100% |  100% |     100% |        100% |      100% |
| `brand_understated`   |     4 |    100% |  100% |     100% |        100% |      100% |
| `brand_variant`       |     5 |    100% |  100% |     100% |        100% |      100% |
| `dci_exact`           |     5 |    100% |  100% |     100% |        100% |      100% |
| `dci_salt`            |     4 |    100% |  100% |    83.3% |       91.7% |       n/a |
| `dossier_combination` |     3 |    100% |  100% |     100% |        100% |      100% |
| `not_found`           |     4 |    100% |   n/a |      n/a |         n/a |       n/a |
| `registration`        |     4 |    100% |  100% |     100% |        100% |      100% |
| `typo`                |     5 |    100% |  100% |    90.0% |        100% |      100% |

### Equivalence

All 12 sampled groups match exactly: micro and macro precision, recall, and F1 are 1.0. The resolver partitions the 1,034 products into 377 groups, the same partition as the fixture key over the full set. The largest sampled group has 17 products (`celecoxib 200MG gélule`); the smallest is a singleton (`AMLODAL 10MG COMPRIME SECABLE`) that must not merge with another amlodipine form.

## 7. What failed, and what remains weak

- **Salt-family ranking at the third slot.** For `cefuroxime axetil`, the third candidate is plain `CEFUROXIME`, so precision@3 is 2/3 on that case. The two axetil rows rank first. The base substance is a plausible but not exact answer; a stricter salt preference would move it behind `CEFUROXIME SODIQUE` or drop it from the top three, at the cost of hiding the base substance.
- **Recall@3 on large expected sets.** `DOLIPRAN` has six presentations and `XAREG` has four; a three-item list cannot cover them. Precision@3 is the list metric; recall is reported for completeness.
- **Register noise is real.** The artifact contains misspellings (`SUSPENSSION`), duplicated salt spellings, and DCI strings with `**` and `E` suffixes. The resolver normalises the ones exercised by the fixture; it does not clean the artifact.
- **The fixture is not pharmacist-reviewed.** `pending_human_spot_check` is recorded in the manifest. Ambiguity expectations for salts are derived from register rows, not clinical judgement.
- **The resolver is a library feature.** The scored reasoning path still uses the exact-fold resolver in `packages/api/src/adapters/retrieval/graph-reasoning.ts`. Wiring this resolver into that path would change the 12-scenario baseline and needs its own measurement.
- **Equivalence is substance + dosage + form, not therapeutic equivalence.** Different salts of the same base substance at the same dose and form are grouped, per the requirement's wording. Excipients, release mechanism, and bioavailability are not modelled.

## 8. Reproduction

```bash
bun run names:generate   # rebuild the fixture from the artifact (maintainer only)
bun run names:verify     # read-only independent check
bun run names:measure -- --assert --out tooling/rules/eval/names/results/names-2026-12-09.json
```

`names:measure` writes the JSON report and the Markdown table next to it. `--assert` fails when a manifest threshold is breached. The generated `tooling/rules/eval/names` directory is excluded from `oxfmt` because the formatter would change the committed hashes; the generator owns that formatting.

## 9. Files

| Concern                   | Path                                                           |
| ------------------------- | -------------------------------------------------------------- |
| Resolver and equivalence  | `packages/modules/src/retrieval/kg/name-resolution.ts`         |
| Unit tests (31)           | `packages/modules/tests/name-resolution.test.ts`               |
| Fixture generator         | `tooling/rules/scripts/generate-register-names.ts`             |
| Fixture verifier          | `tooling/rules/scripts/verify-register-names.ts`               |
| Fixture helpers           | `tooling/rules/scripts/lib/name-fixture.ts`                    |
| Case and equivalence data | `tooling/rules/eval/names/`                                    |
| Measurement worker        | `packages/api/src/workers/retrieval/measure-register-names.ts` |
| Measured report           | `tooling/rules/eval/names/results/names-2026-12-09.md`         |
