# Remediation plan - Semaines 5/6 (2026-12-10)

Source: six independent read-only audits of `main` at `14f111a` against the RCR project brief
(cahier des charges) and the Semaine 5/6 deliverables. This plan closes the audited gaps.

## Excluded this round (owner decision)

- OCR (implemented but never exercised) - deferred.
- CI wiring and the nightly workflow - deferred.
- Official clinical coverage expansion (ANPP/EMA sources) - deferred.
- External actions that cannot be done from this checkout: production deployment, demo account,
  timed rehearsal / backup recording. These remain owner actions.

## Protocol

1. **Wave 1 - implementation:** 8 implementers work in parallel on disjoint file ownership.
   Each writes `docs/work/WP<n>-report.md` with files, commands, evidence and blockers. `docs/work/` is gitignored, so these reports are working notes and are not part of the repository.
2. **Wave 2 - blind audit:** auditors get the requirement area only. They verify artifacts
   independently, treat implementer reports as claims (not evidence), and return PASS/FAIL with
   findings.
3. **Fix rounds:** every failed area is fixed and re-audited by a NEW blind auditor.
   Repeat until all areas PASS or a blocker is documented honestly.

Rules for every agent: no fabricated measurements; AI-assisted annotations are labelled as such;
annotations quote the source verbatim; no secrets; Bun only; no weakening of tests, lint rules or
detectors; do not edit `docs/PLAN-W5-W6.md` or this file; no commits.

## Work packages

| WP  | Area                                  | Brief requirement                       | Owns (main paths)                                                                                                                                                                                                                                                         | Acceptance                                                                                                                      |
| --- | ------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Corpus evaluation                     | F1 relevance filter, F2 extraction rate | `tooling/collection-lab/**`, `tooling/cleaning-lab/eval/**`, `docs/data/**`, `docs/extraction-evaluation.md`                                                                                                                                                              | 20-notice annotated sample + per-section P/R/F1 published; labelled relevance sample + confusion matrix                         |
| 2   | Source disagreements                  | F5 reconcile sources                    | `tooling/rules/eval/disagreements/**`, `tooling/rules/scripts/verify-source-disagreements.ts`, `docs/conflict-decisions.md`                                                                                                                                               | >= 10 real annotated disagreements, verbatim quotes, retained source per authority, verifier passes                             |
| 3   | Citation and number hardening         | F4 numeric control                      | `packages/contracts/src/retrieval-{citation,numeric}.ts`, `agent-evidence.ts`, `apps/harness/agent/hooks/citation-guard.ts`, `lib/grounding-decision.ts`, tests, `docs/citation-policy.md`                                                                                | numbers checked against the cited passage; units heures/jours/fois; block on unsupported; 10-question audit filled              |
| 4   | Agent scripts + adversarial principal | W6 autonomous chaining                  | `apps/harness/evals/**` (new), `apps/harness/tests/**` (new, prefixed), `tooling/agent-scripts/**`, `docs/agent-scripts.md`                                                                                                                                               | 3 end-to-end scripts with >= 2 agent-chosen tools, verbatim transcripts, honest real-vs-stubbed scope; principal-override tests |
| 5   | UI gaps (web + mobile parity)         | F6 interface, F5 display                | `apps/web/src/features/agent/**`, `apps/mobile/src/features/agent/**`, `packages/services/src/retrieval/authority.ts` + tests                                                                                                                                             | passage-level deep link with highlight, conflictType rendered, versions panel, no silent overlap cap                            |
| 6   | Production-path wiring                | F3, F4                                  | `packages/api/src/adapters/retrieval/graph-reasoning.ts`, `apps/harness/agent/{tools,agent.ts,instructions.md}`, tests (new)                                                                                                                                              | resolver used in production path; equivalent-products tool; bounded patient-context tool with explicit limits                   |
| 7   | Generation metrics                    | F6 evaluation                           | `packages/benchmark/src/{evaluation,cli}/**`, `packages/benchmark/tests/**`, `packages/benchmark/runs/arms-report.md`, `packages/benchmark/data/v1/dataset.meta.json`, `docs/generation-metrics.md`, `packages/benchmark/runs/generation-metrics/generation-metrics.json` | citation completeness + cached faithfulness judge over the committed answers, raw results committed                             |
| 8   | Docs, compliance record, journal      | F1, W6 repository                       | `README.md`, `JOURNAL.md`, `docs/**` (except other WPs' files and `docs/data/**`)                                                                                                                                                                                         | committed source-compliance table, doc drift fixed against code, honest journal backfill                                        |

## Evaluation standards (established methodology)

These apply wherever a WP produces a measurement:

- **Extraction evaluation:** per-section precision / recall / F1 with an explicit boundary-matching
  rule (exact span vs overlap), micro and macro averages, stated denominators, and stratified
  sampling. A single-annotator sample is labelled as such; inter-annotator agreement is reported
  when more than one annotator exists.
- **Relevance filter:** confusion matrix (precision, recall, FP/FN lists) on a labelled sample whose
  sampling method is stated.
- **Faithfulness:** decompose the answer into claims, give each claim a binary supported/unsupported
  verdict against the retrieved context, and report the share of supported claims. The judge gets
  structured JSON output, temperature 0, an explicit ban on outside knowledge, paraphrase allowed,
  and must not penalize hedges or abstentions (no-claim answers are counted separately, never
  scored as perfectly faithful).
- **Citation completeness:** claims that should be cited vs claims with a supporting citation,
  reported as citation precision and citation coverage separately.
- **Judge calibration:** judge results are labelled as judge results and their agreement with the
  human adjudication is reported where a human reference exists.
- **Disagreements:** every annotation is verbatim-quotable with file and offsets, the retained source
  follows the authority precedence, and pairs are deduplicated.

## Blind-audit acceptance

An area passes only when the auditor independently confirms every acceptance item from committed
artifacts (code, data, reproducible command output), with no unlabelled claim, no fabricated number
and no test or detector weakened to make the result green.
