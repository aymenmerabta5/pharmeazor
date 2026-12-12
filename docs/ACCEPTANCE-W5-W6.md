# Acceptance matrix — Weeks 5 and 6

- **Date:** 2026-12-11, revised 2026-12-12 after the local stack ran.
- **Baseline:** `561b858`, plus the Week-5 closure commit that adds this file.
  `git log -1 -- docs/ACCEPTANCE-W5-W6.md` names that commit.
- **Scope:** the Week-5 checkpoint (update, sources, explainability, tools) and
  the Week-6 checkpoint (agent, platform, submission, defence), mapped to the
  brief's B/C/D/E requirements in `docs/SUBMISSION.md`.
- **Rule:** an item is marked delivered only from a committed artifact, a
  reproducible command, or a test that ran in this checkout. Runtime claims that
  need Docker, Postgres, Neo4j, a model provider, a browser, or the production
  host are marked as not run here when the environment is absent; the
  2026-12-12 revision records the runs that became possible. Pharmacist/clinical
  review is not pursued by owner decision; the machine annotations stay
  machine-annotated.

## Verdict legend

| Verdict               | Meaning                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Delivered             | The artifact and its check are committed; the check ran in this checkout.                                   |
| Delivered with limits | The artifact is committed and tested, but a named part is absent or a runtime check was not run here.       |
| Partial               | Some required evidence is absent and named in the row.                                                      |
| Not run here          | The code/definition exists, but the check needs an environment this checkout does not provide.              |
| Owner action          | Only the project owner can perform or verify it (deployment, upload receipt, rehearsal, clinical sign-off). |
| Not pursued           | Explicitly excluded by owner decision, with the reason recorded.                                            |

## Week 5 checkpoint

| #   | Deliverable                   | Verdict               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | What is missing / not run                                                                                                                                                                                                                                                                                                                           |
| --- | ----------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Update and versions           | Delivered with limits | `docs/VERSIONS.md` records one identity per layer. The answer source panel shows source, authority, regulator publication date, collection date, Thesaurus edition when used, and the graph build id projected from reasoning diagnostics. `retrieval_document_versions` archives the outgoing row on content change; the web and mobile panels list snapshots with dates and hashes, diff one snapshot against the live document, and compare any two snapshots side by side.                                                                                            | An as-of view is not delivered: the archive stores supersession time but no validity interval. No committed multi-version notice exists, so the live panel shows the empty history until a changed document is re-imported. The corpus is unchanged, so the light path applies and no refresh measurement exists.                                   |
| 2   | Cite the sources              | Delivered             | `docs/citation-policy.md` records the 10-question audit at 10/10 PASS with verbatim quotes and cited chunk ids, pinned by `packages/modules/tests/retrieval-citation.test.ts`. Runtime citation and numeric validation live in code, not prompt text.                                                                                                                                                                                                                                                                                                                     | None for the audit. The live browser rendering of the audit was not re-exercised in this pass; the stack runs, but the audit page itself was not captured.                                                                                                                                                                                          |
| 3   | Manage versions and conflicts | Delivered with limits | `authorityOverlaps` and `numericDivergence` are rendered on web and mobile (`agent-conflicts.tsx`). `tooling/rules/eval/disagreements/annotations.jsonl` holds 11 records with verbatim quotes and offsets; the verifier prints `PASS_PENDING_PHARMACIST_REVIEW`; `docs/conflict-decisions.md` records all 11 decisions.                                                                                                                                                                                                                                                  | Clinical sign-off is not pursued. No screenshot of the banner in a live browser; the database runs, but the banner was not captured in this pass. The `pending pharmacist review` string is the annotation's preserved identity, not a planned action.                                                                                              |
| 4   | Display the trace             | Delivered with limits | The folded trace shows steps, tool calls, retrieval counts, graph-arm status, pipeline elapsed time and the final verdict. It folds by default. The 2026-12-11 pass added a validated reasoning path (`packages/contracts/src/reasoning.ts`), a relation projection (`packages/contracts/src/agent-evidence.ts`), and grouped graph-edge, interaction and source-overlap views on web and mobile. Tests: `packages/modules/tests/reasoning-trace-path.test.ts`, `packages/modules/tests/agent-evidence-relations.test.ts`, `apps/harness/tests/reasoning-client.test.ts`. | No browser render or screenshot of a two-tool trace; the stack runs, but the trace was not captured in this pass. The relation tests are unit and parser tests, not a live model run.                                                                                                                                                               |
| 5   | At least one real tool        | Delivered with limits | Two real tool outputs are recorded in `docs/PLAN-W5-W6.md`: `lookup_algerian_registry("DOLIPRANE")` returns 16 register rows, and `check_interaction("warfarine", "paracétamol")` returns `ANTIVITAMINES K\|PARACETAMOL` at précaution d'emploi, edition `2023-09`. Both were produced by `bun run retrieval:demo-tools`.                                                                                                                                                                                                                                                 | The third suggested query, `search_medical_corpus("AUGMENTIN contre-indications")`, returns cited chunks but was not a relevance pass on 2026-12-12: the CPU reranker was stopped, so fusion order put dosage chunks above contraindications. See `docs/PLAN-W5-W6.md` §5. The acceptance only requires two real tools, and those two are recorded. |

## Week 6 checkpoint

| #   | Deliverable         | Verdict               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | What is missing / not run                                                                                                                                                                          |
| --- | ------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6   | Autonomous chaining | Delivered with limits | Three scripts are authored in `tooling/agent-scripts/`; `docs/agent-scripts.md` records **3 passed, 7 gates passed** with verbatim transcripts in `tooling/agent-scripts/transcripts/`. A 2026-12-11 live-stack replay against Postgres, Neo4j and the TEI servers passed the same three scripts; transcripts are in `tooling/agent-scripts/transcripts-live/`. Stop conditions are documented in code and `docs/RETRIEVAL.md`.                                                                                                                                                                      | The deterministic stub mode is authored but unmeasured: Eve 1.0.1 refuses tool stubs for this caller (`Tool stubbing is not permitted for this caller.`). No stub-capable deployment was used.     |
| 7   | Final platform      | Partial               | `/agent` is the accepted web demonstration; no `/demo` route was added. `/api/health` returned HTTP 200 with the expected security headers on 2026-12-10 and again on 2026-12-12. `bun run seed:rbac-demo` created `admin@`, `subscriber@` (Pro) and `guest@pharmeazor.local`, and all three sign in; `bun run dev` reaches ready with Next on 3000 and Eve on 4274, and the Playwright smoke suite passes 5/5, and `e2e/agent.spec.ts` passes 9/9 with 1 skipped under one worker. The surfaces changed in this pass are mirrored on web and mobile and pass both apps' typechecks, lint and tests. | No deployment to the production host and no complete end-to-end parity walkthrough. `/agent` renders and its specs pass, but no model turn was sent, so a full answer walkthrough is not recorded. |
| 8   | Complete submission | Partial               | The repository is tagged `w5-w6-2026-12-11-closure` and the tree is clean after this closure commit. `docs/DATA.md` records the R2 data bundle. `JOURNAL.md`, `docs/SUBMISSION.md`, `FINAL-VERIFICATION.md`, this matrix and `docs/Pharmeazor-defence.pptx` are committed. The deck's PPTX export is 15 slides and its ZIP container tests clean.                                                                                                                                                                                                                                                    | The final project report as a PDF is not assembled, and the benchmark has not been reproduced from a clean checkout plus the data bundle in this environment.                                      |
| 9   | Defence             | Partial               | A 15-slide Marp deck covers problem, scope, architecture, provenance, retrieval, names, graph reasoning, answer contract, demo flow, limits and closing. `docs/DEFENSE.md` holds the 12-minute run sheet and Q&A prep. The PPTX is exported with the pinned CLI.                                                                                                                                                                                                                                                                                                                                     | No timed dry run, no backup screenshots, and no screen recording. Those are owner actions and are not claimed.                                                                                     |

## Brief requirement map

| Requirement                           | Verdict               | Pointer                                                                                                                                                                                                                                     |
| ------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1 — Collect sources, keep provenance | Delivered with limits | `tooling/collection-lab/`, `docs/sources.md`, `docs/SOURCE-COMPLIANCE.md`, `docs/ACL-TRUST.md`. Coverage is the committed corpus, not the full register; the Ministry nomenclature terms conclusion is still pending.                       |
| B2 — Extract useful sections          | Partial               | `apps/harness/agent/tools/extract_document.ts`, `docs/extraction-evaluation.md`: 20 notices, micro P 0.9873 / R 0.9750 / F1 0.9811. Labels are AI-assisted; clinical sign-off is not pursued.                                               |
| B3 — Normalize medicine names         | Delivered with limits | `packages/modules/src/retrieval/kg/name-resolution.ts`, `docs/name-resolution-evaluation.md`: 51 queries, verdict/top-1/exact set 100%, 0 silent, 0 false; equivalence 12/12. The fixture remains `pending_human_spot_check`.               |
| B4 — Answer with evidence             | Delivered with limits | Hybrid retrieval, citation validation and the imposed four-part answer are delivered; `docs/benchmark.md` reports 41/50 for `rag-rerank`. The full Eve model run is not measured; 2 of 10 base evals are no-stub and passed.                |
| B5 — Reconcile sources                | Delivered with limits | Web/mobile conflict UI, 11 machine-assisted annotations, verifier `PASS_PENDING_PHARMACIST_REVIEW`, `docs/conflict-decisions.md`. Clinical sign-off is not pursued and is not a pending action.                                             |
| B6 — Interface and test set           | Partial               | Web and mobile agent surfaces, sources panel, trace relations, json-render answer surface, document-version panel with side-by-side compare, and the 50-question benchmark. An as-of version view is not delivered.                         |
| C — Data and sources                  | Delivered with limits | Deterministic register projection (`docs/KG.md`), authority ranking, per-source table (`docs/sources.md`). Coverage is partial and the corpus is closed at 40 medicines.                                                                    |
| D — Technical framework               | Delivered             | Collect → clean → chunk/contextualise → index → hybrid retrieve → rerank → compose → cite → verify. Eve harness, PostgreSQL/pgvector + BM25, optional Neo4j graph arm.                                                                      |
| E — Answer format and evaluation      | Delivered with limits | Four-part answer, trajectory evals, citation/numeric gates, generation metrics from a cached judge (`docs/generation-metrics.md`: citation precision 87.0%, faithfulness 94.2% over 199/200). The judge has no human agreement measurement. |

## What this pass changed

- The reasoning contract gained an optional, strictly parsed `path`, and the
  modules project `reasoningTracePath` into both the model and fallback payloads.
- `AgentEvidence` gained a bounded, deduplicated relation list covering validated
  graph edges, deterministic interaction rows and measured source overlaps.
- Web and mobile traces render the relations in groups; the answer bubble and
  trace consume the same projection.
- Web and mobile document-version panels gained a side-by-side comparison of any
  two snapshots, including the live document. The comparison is stored text, not
  an as-of reconstruction.
- The submission docs, acceptance matrix, conflict-status wording and defence
  deck were brought in line with the code; the deck was exported to
  `docs/Pharmeazor-defence.pptx`. `docs/DEPOSIT.md` hands the upload to the
  owner with an empty receipt table, so no deposit is claimed before it exists.

## Reproduce the checks that can run here

```bash
bun run typecheck
bun run lint:all
bun run format:check
bun run test
bun test packages/modules/tests/reasoning-trace-path.test.ts \
  packages/modules/tests/agent-evidence-relations.test.ts \
  apps/harness/tests/reasoning-client.test.ts \
  apps/web/tests/agent-document-versions.test.ts \
  apps/mobile/tests/agent-document-viewer.test.ts
bun x --bun @marp-team/marp-cli@4.5.1 docs/DEFENSE-SLIDES.md --pptx -o docs/Pharmeazor-defence.pptx
```

The full `bun run build` passed on this tree (web and mobile, plus the harness
build). A live `/agent` walkthrough and browser screenshots were not run. The
database-backed retrieval service was exercised on 2026-12-12 (dense + lexical +
graph, five cited chunks, `rerank: failed` with the CPU reranker stopped);
`bun run retrieval:demo-tools` and `retrieval:graph:verify` also ran.
`FINAL-VERIFICATION.md` §11 is the gate replay and states the same split between
what ran and what did not.

## Closure record

- Tag: `w5-w6-2026-12-11-closure`.
- The tree was clean at tagging time; `git status --short` printed nothing.
- This file and the exported deck are part of the tagged commit. A later change
  must update this record and the affected verdicts in the same commit.
- Revision 2026-12-12: rows 2, 3, 4 and 7 and the gate note were updated after
  the local stack ran; the tag itself is unchanged. Rows 2-4 still record the
  missing browser capture, and row 7 still records the missing production
  deployment and parity walkthrough.
