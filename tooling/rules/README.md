# Rule-Based Reasoning Engine workspace

- **Owner:** Rule-Based Reasoning Engine workstream (adem). The name "adem"
  was supplied by the project owner and is not verifiable from the repository.
- **Created:** 2026-12-03, after project-owner approval of the location
  analysis and of the folder name.
- **Location:** `tooling/rules/`. `tooling/` is the repository's home for
  dedicated offline workspaces (`tooling/cleaning-lab/`,
  `tooling/embedding-lab/`, `tooling/collection-lab/`,
  `tooling/storage_lab/`); work in this repository is organized by domain,
  never by person. The folder name `rules` was chosen by the project owner;
  it deviates from the `*-lab` naming of the other tooling folders and is
  recorded here as an owner decision, not a repository convention.
- **Scope:** this workspace tracks the rule-engine workstream. As of 2026-12-04
  the four scoped modules exist in
  `packages/modules/src/retrieval/reasoning/` (see §5): graph-path
  validation (R-04/R-05/R-07), publication-status plus
  evidence-provenance validation (G-01/R-08), missing/incomplete/
  conflicting evidence detection (R-11/R-12), and the deterministic
  conclusion engine (R-13 with R-01/R-02), with the shared claim-scope
  vocabulary in `packages/contracts/src/retrieval-claim-scope.ts`. The
  graph adapter, runtime evidence bundle, live probe, truncation and
  publication diagnostics are implemented in
  `packages/api/src/adapters/retrieval/graph-reasoning.ts` and
  `packages/api/src/workers/retrieval/probe-graph-reasoning.ts`. Named
  query-pattern classification (V-10) remains open; citation validation is
  implemented in the reasoning output validator and, on the conversational
  corpus path, in `packages/contracts/src/retrieval-citation.ts` with the
  harness `citation-guard` hook.

## 1. Status vocabulary

| Status      | Meaning                                                         |
| ----------- | --------------------------------------------------------------- |
| NOT STARTED | No work done on the task.                                       |
| IN PROGRESS | Actively being worked on.                                       |
| BLOCKED     | Cannot proceed until the named dependency is resolved.          |
| IMPLEMENTED | Built; its checks have not yet been executed or passed.         |
| TESTED      | The relevant checks were executed and passed.                   |
| VERIFIED    | The result was independently confirmed against the requirement. |

Nothing is marked TESTED or VERIFIED unless the check actually ran and its
actual result is recorded in [`TEST-RESULTS.md`](./TEST-RESULTS.md).

## 2. Scope of the rule-engine workstream

Defined by the repository in `docs/reasoning-evaluation.md` and
`tooling/rules/eval/reasoning-scenarios/manifest.json`:

- **Path rules.** RS-09 is "a direct test of the rule engine's path rules"
  (`docs/reasoning-evaluation.md`, RS-09 scenario).
- **Interface questions owned or co-owned by the rule-engine workstream**
  (`manifest.json` `open_questions`, `docs/reasoning-evaluation.md` §8):
  - Q1 direction and relationship allowlist (graph adapter with rule engine)
  - Q3 provenance shape for registry facts (rule engine with Person 3)
  - Q5 conflict policy (rule engine with Person 3)
  - Q6 missing, filtered and absent reason codes (rule engine with graph adapter)
  - Q8 citation and evidence ids (rule engine with Person 3)
  - Q11 multi-dossier semantics (rule engine with graph adapter)
- **Verdict labels.** The candidate behaviour labels of
  `docs/reasoning-evaluation.md` §3 are descriptive; "the rule-engine owner
  may rename them" (§3).
- **Scenario promotion.** A scenario becomes reviewed only when "the
  expected behaviour agreed with the rule engine" is recorded
  (`manifest.json` `review_protocol`, line 231).

Not this workstream's responsibility: the graph adapter, the LLM
output schema (Person 3), the scenario matrix (Person 4).

## 3. Workspace structure

```text
tooling/rules/
  README.md               main tracking document (this file)
  IMPLEMENTATION-LOG.md   chronological record of the rule-engine workstream
  TEST-RESULTS.md         every executed check and its actual result
  ARCHITECTURE-ANALYSIS.md repository analysis with file/line evidence
  REASONING-RULES.md      approved rules plus the UNDEFINED register
  VALIDATION-REPORT.md    independent final audit with per-item evidence
  approvals/              recorded graph-population approvals
  eval/                   reasoning scenarios, disagreements and their results
  scripts/                read-only verifiers for the eval artifacts
```

The scoped implementation lives in the application workspace:
`packages/modules/src/retrieval/reasoning/`, exported through
`packages/modules/src/retrieval/index.ts`. `path-validation.ts` has tests in
`packages/modules/tests/retrieval-reasoning-path-validation.test.ts`;
`evidence-provenance.ts` has tests in
`packages/modules/tests/retrieval-reasoning-evidence-provenance.test.ts`;
`evidence-audit.ts` (with `publication.ts`) has tests in
`packages/modules/tests/retrieval-reasoning-evidence-audit.test.ts`;
`conclusion.ts` has tests in
`packages/modules/tests/retrieval-reasoning-conclusion.test.ts`.
The claim-scope vocabulary shared with the retrieval authority policy
lives in `packages/contracts/src/retrieval-claim-scope.ts` and is
re-exported by `packages/services/src/retrieval/authority.ts`.

Mapping of the ten tracking concerns. Concerns 2–7 become concrete
specification documents inside this workspace only when the corresponding
work is approved; filenames are fixed at approval time and are not invented
in advance.

| #   | Concern                                    | Maintained in                                                                          |
| --- | ------------------------------------------ | -------------------------------------------------------------------------------------- |
| 1   | Repository analysis                        | this README (§5) and ARCHITECTURE-ANALYSIS.md                                          |
| 2   | Reasoning rules specification              | REASONING-RULES.md (approved rules + UNDEFINED register)                               |
| 3   | Graph path validation                      | `packages/modules/src/retrieval/reasoning/` plus TEST-RESULTS.md                       |
| 4   | Publication status and evidence provenance | `reasoning/evidence-provenance.ts`, REASONING-RULES.md (G-01/R-08) and TEST-RESULTS.md |
| 5   | Missing and conflicting evidence handling  | `reasoning/evidence-audit.ts`, REASONING-RULES.md (R-11/R-12) and TEST-RESULTS.md      |
| 6   | Deterministic conclusions and verdicts     | `reasoning/conclusion.ts`, REASONING-RULES.md (R-13/R-01/R-02) and TEST-RESULTS.md     |
| 7   | LLM claims and citations validation        | the specification (concern 2)                                                          |
| 8   | Implementation progress                    | IMPLEMENTATION-LOG.md                                                                  |
| 9   | Test results                               | TEST-RESULTS.md                                                                        |
| 10  | Known limitations                          | this README (§10)                                                                      |

## 4. Task status

| Task                                                                              | Status      |
| --------------------------------------------------------------------------------- | ----------- |
| Workspace location analysis                                                       | VERIFIED    |
| Workspace creation (folder + tracking documents)                                  | VERIFIED    |
| Repository analysis — reasoning-engine surfaces                                   | VERIFIED    |
| Reasoning rules specification (concerns 2–7)                                      | IN PROGRESS |
| Graph path validation implementation (R-04/R-05/R-07)                             | TESTED      |
| Graph path validation tests                                                       | TESTED      |
| Publication/provenance validation implementation (G-01/R-08)                      | TESTED      |
| Publication/provenance validation tests                                           | TESTED      |
| Missing/conflicting evidence detection (R-11/R-12)                                | TESTED      |
| Missing/conflicting evidence tests                                                | TESTED      |
| Deterministic conclusions and verdicts (R-13 with R-01/R-02)                      | TESTED      |
| Deterministic conclusion tests (incl. repeated-run reproducibility)               | TESTED      |
| Independent final audit (17 items, fresh execution)                               | VERIFIED    |
| Root-gate repair (local environment, no tracked file)                             | VERIFIED    |
| Graph adapter, runtime bundle, live probe and decision records                    | VERIFIED    |
| Remaining verdict derivations (V-10 query-pattern classification, V-02/V-04/V-05) | NOT STARTED |

## 5. Completed work

- **2026-12-03 — workspace location analysis (VERIFIED).** Repository
  inspection established that `tooling/` is the only sanctioned home for
  dedicated offline workspaces, that work is organized by domain and never
  by person, and that no reasoning workspace or person-named folder
  exists. Executed checks: CHK-001 to CHK-006 in TEST-RESULTS.md. The
  full evidence report (structure, conventions, candidate locations,
  files that future implementation may touch, uncertainties) was
  delivered to the project owner, who approved the `tooling/` location
  and chose the folder name `rules`.
- **2026-12-03 — existence check (VERIFIED).** No equivalent workspace or
  tracking documentation exists: CHK-007 and CHK-008.
- **2026-12-04 — repository analysis of the reasoning-engine surfaces
  (VERIFIED).** Direct source reads of the graph schema and builder, the
  published-graph reader and bridges, the publication gate, the
  approval-gated importer, the authority/conflict module, the provenance
  schema and workers, the agent tools, the offline benchmark citation
  validator, and the test suites, plus targeted negative searches.
  Findings with file/line evidence:
  [`ARCHITECTURE-ANALYSIS.md`](./ARCHITECTURE-ANALYSIS.md). Checks:
  CHK-013 to CHK-018.
- **2026-12-04 — reasoning rules specification (IN PROGRESS).** Rules
  defined in [`REASONING-RULES.md`](./REASONING-RULES.md) from normative
  sources (`AGENTS.md`, `docs/KG.md`, implemented code) plus eight
  decisions adopted by the rule-engine owner in this session: the 12-label verdict
  vocabulary (V-01…V-12), the traversal allowlist and direction rule (Q1),
  the depth policy (Q2), the provenance kinds (Q3), the conflict policy
  (Q5), the reason codes (Q6), the citation contract (Q8) and the
  multi-dossier rule (Q11). Remaining gaps are recorded as UNDEFINED
  (U-01…U-08), not filled by invention. No code implemented at that point.
  Checks: CHK-020 to CHK-023. Also corrected a count error in
  ARCHITECTURE-ANALYSIS.md ("13 candidate labels" → 12).
- **2026-12-04 — graph path validation (TESTED).** Implemented the approved
  path rules R-04 (directed allowlist), R-05 (depth policy) and R-07
  (path validity) as a pure validator in
  `packages/modules/src/retrieval/reasoning/path-validation.ts`. It reuses
  `validateGraphBatch`, `GRAPH_EDGE_ENDPOINTS`, `GRAPH_ID_PREFIX` and
  `isPublishedGraphRecord`; it does not duplicate the builder, reader or
  bridge. It validates nodes, relationships, directions, direct paths and
  multi-hop paths, returns the first failing R-07 clause with a reason code,
  and keeps the original `GraphNode`/`GraphEdge` records in the result.
  Tests: 21 focused and 154 package-wide, all passing. Package typecheck,
  lint and format checks pass. Checks: CHK-024 to CHK-034. Root gates have
  pre-existing failures recorded in §9; they are not caused by this change.
  The query-pattern layer, verdict assignment, evidence bundles, citation
  validation and adapter integration remain unimplemented.
- **2026-12-04 — root-gate repair (VERIFIED).** Diagnosed the failing root
  gates to three local-machine causes, none of which exists on CI, and
  repaired them without changing any tracked file (CHK-035 to CHK-044):
  a stale local `node_modules` missing `@repo/benchmark`'s declared
  devDependencies; a leftover untracked `apps/eve/` containing only
  gitignored `.eve`/`.turbo` dev caches, whose missing manifest aborted
  the checkers' package discovery and made every app resolve to the root
  package (the source of the manifest blocker, all 37 mobile
  `frontend-form-owner` findings and the 38 ghostinit highs); and a
  six-day-old gitignored `apps/web/.next` cache still referencing the
  deleted `src/app/storage` route. Root `typecheck` (23/23 packages),
  `lint:all` (all stages), `ghostinit check --json` (zero findings) and
  root `test` (11/11 workspaces) now pass.
- **2026-12-04 — publication status and evidence provenance (TESTED).**
  Implemented the approved publication gate (G-01) and per-claim provenance
  contract (R-08) as a pure validator in
  `packages/modules/src/retrieval/reasoning/evidence-provenance.ts`. It
  reuses `isPublishedGraphRecord`, `validateGraphBatch`,
  `GRAPH_PUBLISHED_RECORD` and the existing `sha256` helper. It supports
  exactly the two approved provenance kinds, `registry_fact` and
  `text_span`; every missing or unverifiable field is returned as an
  explicit issue and the original input is preserved. A complete
  lifecycle triple outside the gate is reported as `excluded_unpublished`
  (V-08) with `filtered_by_publication_gate` (RC-03); a missing or
  unrecognized triple is unverifiable with `verdict: null` because no
  verdict is adopted for it (U-04). Tests: 22 focused and 176 package-wide,
  all passing. Root `typecheck`, `format:check`, `lint:all`, `test` and
  `build` pass, and `ghostinit check --json` reports zero findings.
  Checks: CHK-048 to CHK-069. The `:Evidence`/`HAS_EVIDENCE` lifecycle gap
  is recorded as U-09; the published reader does not yet expose the full
  span fields. Verdict assignment, evidence bundles, citation validation
  and adapter integration remain unimplemented.

- **2026-12-04 — missing, incomplete and conflicting evidence detection
  (TESTED).** Implemented the approved missing-evidence representation
  (R-11) and conflicting-evidence representation (R-12) as a pure audit in
  `packages/modules/src/retrieval/reasoning/evidence-audit.ts`, with the
  shared lifecycle classification in `reasoning/publication.ts` and the
  claim-scope vocabulary moved to
  `packages/contracts/src/retrieval-claim-scope.ts` (re-exported by
  `authority.ts`, so the services surface is unchanged). Missing evidence
  reports V-03 with RC-01/RC-02 using the real build edge counts (a
  missing count is reported, never read as zero), V-08 with RC-03 and the
  filtered count when every candidate is explicitly unpublished, and no
  verdict for missing/unverifiable lifecycles; unpublished properties are
  never leaked. Conflicting evidence reports V-07 with both claims and no
  winner — no precedence, no ranking, and a same-source disagreement is
  still a conflict. A disagreement with incomplete provenance is kept as
  a conflict review with `verdict: null` and its blockers, never dropped
  or resolved. Tests: 32 focused and 208 package-wide, all passing. The
  first `ghostinit check` run failed on one HIGH import-boundary finding
  caused by this change; it was repaired by the contracts move and every
  gate re-run (CHK-078 to CHK-087). Root `typecheck`, `format:check`,
  `lint:all`, `test`, `build`, `ghostinit check --json` (zero findings)
  and `ghostinit sync --check --json` pass. Verdict assignment, the
  runtime evidence-bundle contract (R-10), citation validation and adapter
  integration remain unimplemented.
- **2026-12-04 — deterministic conclusions and verdict generation
  (TESTED).** Implemented the approved deterministic verdict assignment
  (R-13) with the supported and not-recorded conclusion rules (R-01,
  R-02) composed in, as the pure engine
  `packages/modules/src/retrieval/reasoning/conclusion.ts`
  (`evaluateReasoningConclusion`). It validates the submitted path
  (R-07), the optional absence check (R-11) and the asserted claims
  (R-08/R-12) up front, then assigns V-01 `supported`, V-03
  `not_recorded`, V-07 `conflict`, V-08 `excluded_unpublished`, V-09
  `disallowed_relationship` or V-11 `unsupported_depth` by a fixed
  documented precedence — or abstains with `verdict: null` and the
  blocking reasons when no adopted label applies (U-04; required
  behaviour per `AGENTS.md:71`). `REASONING_VERDICTS` quotes the twelve
  adopted labels so no verdict outside the adopted vocabulary can be
  emitted. No model, clock, random source, confidence score or threshold
  is involved, and the applied rule, reason code, verdict id, full
  validation trace and the unchanged input are returned with every
  conclusion. An absence conclusion additionally requires the R-02 build
  identity. Tests: 27 focused (including repeated-run byte
  reproducibility over the same supported, conflict and abstention
  inputs) and 235 package-wide, all passing. Root `typecheck`,
  `lint:all`, `test`, `build`, `ghostinit check --json` (zero findings)
  and `ghostinit sync --check --json` pass; root `format:check` fails
  only in `@repo/benchmark` on four `runs/` artifacts newly un-ignored by
  concurrent project-owner benchmark work staged during this session —
  user-owned files, deliberately not touched (CHK-088 to CHK-102). The
  query-pattern layer, the runtime evidence-bundle contract (R-10),
  citation validation (R-09/R-10), the LLM explanation step and adapter
  integration remain unimplemented; V-02, V-04, V-05, V-06, V-10 and
  V-12 are never assigned because their derivation paths are UNDEFINED
  or unimplemented.

- **2026-12-04 — independent final audit (VERIFIED).** Re-verified all
  seventeen audit items against the actual repository without trusting the
  tracking documents: re-executed the four reasoning suites (102 pass,
  452 assertions on 2026-12-04; the same four suites pass 106 with 478
  assertions on 2026-12-11), the full `@repo/modules` suite (235 pass, 1247
  assertions), the contracts and services gates, the root gates, and the
  runnable CI stages (retrieval gate, `db:verify`, `audit:lock`). Full
  per-item evidence in [`VALIDATION-REPORT.md`](./VALIDATION-REPORT.md).
  Three findings: the Entry-10 assertion count was wrong (161 recorded; 130
  actual — corrected); five workspace markdown documents failed the CI root
  formatter (`oxfmt --check .` covers this folder) — formatted and passing;
  and the CI supply-chain stage failed on the pre-existing HIGH advisory
  `dompurify:GHSA-hrxw-jjj6-2g2j`. That advisory was subsequently cleared by
  the root `dompurify@3.5.0` override and lock re-attestation; `audit:lock`
  and `audit:dependencies` now pass. Checks: CHK-103 to CHK-114.

- **2026-12-04 — Graph adapter, bundle and live probe (VERIFIED).**
  Entity resolution, directed 1–4-hop Cypher, complete path/provenance
  preservation, truncation, publication diagnostics, evidence bundles and a
  read-only live probe are implemented. Mocked suites pass and live 1-, 2-, 3-
  and 4-hop paths were validated against the applied registry graph. The live
  graph now also carries 383 document nodes and 343 `PUBLISHED_BY` edges
  (`retrieval:import:documents`; 528 indexed document rows across 383 document
  ids), and a document edge passed the path validator.
  `retrieval:graph:reasoning:bundle` reaches `supported` / `V-01` with a
  complete claim and the registry-chain evidence, and
  `retrieval:graph:reasoning:benchmark` measured the four-hop query budget.
  `reasoning:scenarios:verify` passed against the applied artifact and the
  manifest pin on the environment that recorded the probe (CHK-124). The artifact in this checkout was re-pinned by the owner to `d13453fd…`
  (SHA-256 `42a2dd6b…`, 3,187 nodes / 14,869 edges) and is materialized by
  `retrieval:fetch:graph`; the verifier passes all 48 facts and the identity
  checks (CHK-138, CHK-140). Decision
  records are in
  [`REASONING-RULES.md`](./REASONING-RULES.md) §5.1 and the scenario manifest.
  The 2026-12-05 approved evidence publication populated `MENTIONS` from
  published text spans; the current pinned registry projection carries none
  (see the 2026-12-09 re-pin and CHK-144). No document-to-entity mention is
  inferred without a published text span.

- **2026-12-05 — Evidence attachment lifecycle and explicit publication
  (TESTED).** The importer now writes a complete candidate lifecycle
  (`unpublished/pending/quarantined`) and `schemaVersion = kg-v1` on every
  `:Evidence` node and `HAS_EVIDENCE` edge. The new
  `retrieval:graph:publish` stage requires the exact approval hash recorded on
  the import run and promotes entities, structural relationships, evidence and
  attachment edges to `published/approved/promoted`. The reviewed subset in
  `tooling/rules/approvals/graph-population/approval.json` was applied:
  1,746 entities, 5,294 relationships, 23,444 Evidence nodes, 38,032
  `HAS_EVIDENCE` edges and 3,344 `MENTIONS` edges were live and published at
  that publication; the current pinned projection carries no `MENTIONS` edges.
  The runtime reasoning reader's
  live Cypher parameter names were also corrected; it loaded 309 facts and 30
  text-evidence items for a dose-form question. Tests: `graph-import`,
  `publish-graph`, `reasoning-graph-bundle`.

- **2026-12-05 — Four-hop latency and request cap (TESTED).** Pattern statements
  now run in concurrent chunks and a supplied end id is bound before expansion.
  The 20-run targeted four-hop probe measures p50 4.93 s, p95 7.23 s and max
  9.16 s, down from the 16.09 s one-shot observation. The bundle request path is
  hard-capped at two hops; a read immediately after a Neo4j restart can still be
  cold. Tests: `retrieval-graph-reasoning`, `verify-graph-reasoning-bundle`.

- **2026-12-07 — Scenario scoring enabled (SCORED, PROVISIONAL).** Scoring was
  enabled at explicit repository-owner direction and the owner-approval
  precondition was removed from `manifest.json` and the verifier. The new
  read-only scorer `packages/api/src/workers/retrieval/score-reasoning-scenarios.ts`
  (`bun run reasoning:scenarios:score`) executes all 12 reviewed scenarios
  against the live graph adapters and the local artifact. Result: 11/12
  scenarios passed, 12/13 expected labels observed (scenario score 0.9167,
  label score 0.9231). RS-06 is the only failure: the unknown `TREATS` edge is
  rejected by path validation and the adapter without a
  `disallowed_relationship` verdict object; `excluded_unpublished` is observed.
  The report is
  `eval/reasoning-scenarios/results/score-2026-12-07.json`. The scored artifact
  is local `6225e7e1...` / `e706aedc...` (2,781 nodes / 14,438 edges), not the
  pinned `ea87ae00...` / `37020c85...`; the result is provisional and is not a
  baseline. See CHK-133. This 2026-12-07 run is historical: RS-06 was fixed and
  the scenarios were rebuilt and rescored on 2026-12-09 (12/12; see the next
  entry).

- **2026-12-09 — Authority alignment and H0 fixes (DONE).** `config.yaml` is the
  canonical source registry; `sources.csv` is its derived cache. Collection-lab
  gained `check-authority` and `sync-registry [--dry-run]` (wired into `init`
  and `verify`), and `authority.ts` now reserves level 2: official Algerian is
  1, foreign institutional is 3, Algerian professional is 4. Scenarios reference
  `authorityLevel` as `{"fromSource":"SANTE_MSP"}` (protocol v2) and the
  verifier resolves it from the registry. The local artifact still records
  `SANTE_MSP = 2`, so `reasoning:scenarios:verify` still fails the four
  authority assertions plus the two pinned-artifact identity assertions until
  the graph is rebuilt and re-pinned. The verifier now also refuses a
  non-pinned artifact unless `--provisional` is passed, and a provisional
  result is never a pass. The real registry was restored from R2 (it already
  had `SANTE_MSP=1`) and `PHARMNET_CATALOG` was synced to 4. The graph was then
  rebuilt from the corrected registry (`d13453fd…` / `42a2dd6b…`, 3,187 nodes /
  14,869 edges), applied and verified in Neo4j with 0 mismatches, published to
  R2, and re-pinned by owner override. `reasoning:scenarios:verify` now passes
  with 0 fact-level failures, and the RS-06 fix brings the scorer to 12/12
  scenarios and 13/13 labels. See CHK-136 to CHK-141.

## 6. Pending work (NOT STARTED)

Each item begins only on project-owner approval:

- Remaining decisions: structured-output schema ownership/sign-off (Q10,
  Person 3 with Person 4), graph-read failure behaviour (U-03), search budget
  numbers (U-06), and the Q3/Q5/Q8 sign-offs with Person 3. Q7, Q4, Q9, Q11 and U-09 have
  graph-adapter decision records, and Person 1 countersigned Q4 and the earlier
  U-09 behavior and decided U-04 on 2026-12-04, then countersigned the
  2026-12-05 U-09 change (attachment lifecycle plus publication stage) the
  same day after fresh verification, and re-signed the corrected record
  after its scenario-manifest wording was fixed
  ([`REASONING-RULES.md`](./REASONING-RULES.md) §5.1/§6;
  [`VALIDATION-REPORT.md`](./VALIDATION-REPORT.md) §8).
- Project-owner review approval of the remaining REASONING-RULES.md register.
- An adapter that selects the full R-08 text-span fields
  (`localStart`/`localEnd`, `documentStart`/`documentEnd`, `quoteSha256`) from
  the live graph; the published reader still returns only `evidenceId`,
  `artifactId`, `quote` and `entityId`.
- Person 3’s structured-output/citation contract sign-off and the final
  two-reviewer scenario evaluation. The LLM explanation of an assigned
  verdict is implemented in `packages/api/src/reasoning/service.ts` and
  validated by `packages/modules/src/retrieval/reasoning/output.ts`.
- The offline `registry-graph.json` artifact and the graph builder's CSV inputs
  are not committed. `bun run retrieval:fetch:graph` pulls the pinned
  `d13453fd…` artifact (SHA-256 `42a2dd6b…`, 3,187 nodes / 14,869 edges) and
  validates its identity before replacing the file; it also derives the sibling
  `manifest.json` that the apply/verify workers read. `reasoning:scenarios:verify`
  and `reasoning:chains:verify` pass against it. Rebuilding from scratch still
  needs the graph builder's CSV inputs. The 2026-12-05 `f3cb1dd6...`, older
  `6225e7...` and local `851718…` measurements are historical; they are not the
  current artifact (CHK-118, CHK-121, CHK-122, CHK-123, CHK-129, CHK-138,
  CHK-140).
- `MENTIONS` population is derived from approved published text spans; no
  mention is inferred from co-membership or added without evidence.

## 7. Blocked work

| Work                               | Blocked by                                                                                                                                                     | Evidence                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Peer review of RS-09 and RS-10     | manual scenario review; the labels are approved only under Person 4's 2026-12-04 owner override, and the rule-engine owner countersigned Q4/U-09 on 2026-12-04 | `REASONING-RULES.md` §5.1/§6; `manifest.json` `owner_approval_override`   |
| Pinned-artifact scoring baseline   | the pin is now `d13453fd…`; the 2026-12-07 score remains historical against `6225e7…`; RS-06 is fixed (CHK-141); Q3/Q5/Q8/Q10 remain unsigned                  | `manifest.json` (`scoring_run`, `partial_review`)                         |
| Review of RS-12                    | joint sign-off with Person 3 on Q8 and the structured-output/citation contract                                                                                 | `docs/reasoning-evaluation.md:565-566`; REASONING-RULES.md §6             |
| Validating live text-span evidence | the published reader returns only `evidenceId`, `artifactId`, `quote` and `entityId`; no adapter selects the R-08 span fields yet                              | `packages/api/src/adapters/retrieval/graph-evidence.ts` (`GraphEvidence`) |
| Document `MENTIONS` evidence       | the 2026-12-05 approved subset published 3,344 MENTIONS edges; the current pinned projection carries none until a candidate is approved for import             | `retrieval:graph:import`; `manifest.json`                                 |
| Completing the rules specification | remaining Q3/Q5/Q8/Q10 decisions and U-03/U-06; U-04 is decided; Q4, the earlier U-09 and the 2026-12-05 U-09 change are all countersigned by Person 1         | `tooling/rules/REASONING-RULES.md` §5/§6                                  |

## 8. Files created or modified

Created by this task (2026-12-03):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`

Created by the repository-analysis task (2026-12-04):

- `tooling/rules/ARCHITECTURE-ANALYSIS.md`

Modified by the repository-analysis task (workspace tracking documents
only; nothing outside `tooling/rules/`, no application code):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`

Created by the rules-definition task (2026-12-04):

- `tooling/rules/REASONING-RULES.md`

Modified by the rules-definition task (workspace documents only):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`
- `tooling/rules/ARCHITECTURE-ANALYSIS.md` (correction: "13 candidate
  labels" → 12)

Created by the graph-path-validation task (2026-12-04) — application code:

- `packages/modules/src/retrieval/reasoning/path-validation.ts`
- `packages/modules/src/retrieval/reasoning/index.ts`
- `packages/modules/tests/retrieval-reasoning-path-validation.test.ts`

Modified by the graph-path-validation task (application code):

- `packages/modules/src/retrieval/index.ts` (barrel export only)

Modified by the graph-path-validation task (workspace documents):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`
- `tooling/rules/REASONING-RULES.md` (implementation status)
- `tooling/rules/ARCHITECTURE-ANALYSIS.md` (post-analysis note)

Untouched: the two benchmark files that were already modified before this
work (`packages/benchmark/data/v1/retrieval-trace.jsonl`,
`packages/benchmark/runs/retrieval-baseline.json`), and every unrelated
application file. Closing confirmation: CHK-034.

The root-gate repair (2026-12-04) created and modified no tracked or
untracked repository file: it ran `bun install` against the committed
`bun.lock`, and moved two untracked gitignored caches (`apps/eve/`,
`apps/web/.next/`) outside the repository. Closing confirmation: CHK-044.

Created by the publication/provenance task (2026-12-04) — application code:

- `packages/modules/src/retrieval/reasoning/evidence-provenance.ts`
- `packages/modules/tests/retrieval-reasoning-evidence-provenance.test.ts`

Modified by the publication/provenance task (application code):

- `packages/modules/src/retrieval/reasoning/index.ts` (barrel export only)

Modified by the publication/provenance task (workspace documents):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`
- `tooling/rules/REASONING-RULES.md` (implementation status and U-09)

Untouched: the two pre-existing modified benchmark files and every
unrelated application file (CHK-069).

Created by the evidence-audit task (2026-12-04) — application code:

- `packages/modules/src/retrieval/reasoning/evidence-audit.ts`
- `packages/modules/src/retrieval/reasoning/publication.ts`
- `packages/contracts/src/retrieval-claim-scope.ts`
- `packages/modules/tests/retrieval-reasoning-evidence-audit.test.ts`

Modified by the evidence-audit task (application code):

- `packages/modules/src/retrieval/reasoning/index.ts` (barrel export only)
- `packages/contracts/src/index.ts` (claim-scope re-export only)
- `packages/services/src/retrieval/authority.ts` (imports and re-exports
  the relocated claim-scope vocabulary; the public surface is unchanged)

Modified by the evidence-audit task (workspace documents):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`
- `tooling/rules/REASONING-RULES.md` (R-03/R-11/R-12 status and the
  moved-vocabulary citations, §6 note, §7 summary)
- `tooling/rules/ARCHITECTURE-ANALYSIS.md` (§11 rows updated to the
  current facts)
- `docs/archive/GRAPH_ONTOLOGY.md` (authority.ts line pointers after the
  vocabulary move)

Untouched: the two pre-existing modified benchmark files and every
unrelated application file (CHK-087).

Created by the deterministic-conclusion task (2026-12-04) — application
code:

- `packages/modules/src/retrieval/reasoning/conclusion.ts`
- `packages/modules/tests/retrieval-reasoning-conclusion.test.ts`

Modified by the deterministic-conclusion task (application code):

- `packages/modules/src/retrieval/reasoning/index.ts` (barrel export only)

Modified by the deterministic-conclusion task (workspace documents):

- `tooling/rules/README.md`
- `tooling/rules/IMPLEMENTATION-LOG.md`
- `tooling/rules/TEST-RESULTS.md`
- `tooling/rules/REASONING-RULES.md` (§1/§2 vocabulary status, R-01/R-02/
  R-13 status, §6 note, §7 summary)

Untouched: every application file outside the reasoning module and the
workspace documents, and the concurrent project-owner benchmark work in
`packages/benchmark` (`.gitignore`, `runs/retrieval-metrics.json`,
`runs/retrieval-baseline.json`, `data/v1/retrieval-trace.jsonl`), which
was staged by the owner during this session and was neither modified nor
reverted by this task (CHK-102).

## 9. Tests executed and their actual results

Workspace-creation task:

- Pre-creation existence and baseline checks: CHK-007, CHK-008, CHK-009 —
  all passed, actual results in TEST-RESULTS.md.
- Post-creation verification (read-back of the created files and a
  `git status` comparison against the baseline): CHK-010, CHK-011 —
  passed. Read-back confirmed all three files with the intended content;
  post-creation `git status` showed exactly the three new untracked
  `tooling/rules/` files and the two pre-existing modified files
  unchanged. Actual results in TEST-RESULTS.md.

Repository gates (`typecheck`, `lint:all`, `format:check`, `test`,
`build`, `ghostinit check`): **not executed for this change**. It adds
untracked Markdown files in a folder that is not a registered workspace and
modifies no application code, no workspace registration, and no tracked
file, so those gates have nothing to evaluate here. No unexecuted check is
reported as passed. When implementation work begins, the gates required by
`AGENTS.md` will run and be recorded in TEST-RESULTS.md.

Repository-analysis task (2026-12-04):

- Inspection searches and read-backs: CHK-013 to CHK-018, results in
  TEST-RESULTS.md — all passed. Repository gates were again not executed:
  the change adds and edits untracked Markdown files under
  `tooling/rules/` only and touches no application code.

Rules-definition task (2026-12-04):

- Pre-creation existence check, `AGENTS.md` citation-line verification,
  read-back of REASONING-RULES.md, and a closing `git status`: CHK-020 to
  CHK-023, results in TEST-RESULTS.md. Repository gates not executed —
  untracked Markdown under `tooling/rules/` only; no application code
  touched.

Graph-path-validation task (2026-12-04):

- Focused path-validation tests: **21 pass, 0 fail, 81 assertions**
  (CHK-025).
- Full `@repo/modules` suite: **154 pass, 0 fail, 876 assertions**
  (CHK-029).
- `@repo/modules` typecheck: **no type errors in 151 files** (CHK-026).
- `@repo/modules` lint: **pass** (CHK-027).
- `@repo/modules` format:check: **pass** after formatting (CHK-028).
- Root `format:check`: **25 of 25 tasks pass** (CHK-031).
- Root `typecheck`: **FAILED** in `@repo/benchmark` because `drizzle-orm`
  and `@repo/database` are not installed in that package; `@repo/modules`
  passed (CHK-030). Pre-existing, unrelated to this change.
- Root `lint:all`: **FAILED** in pre-existing `apps/mobile`
  `frontend-form-owner` findings and the `apps/eve` package-manifest
  blocker; the package-level lint passed (CHK-032).
- `ghostinit check --json`: **FAILED** with 1 blocker and 38 high-severity
  pre-existing findings; no finding names the new reasoning files
  (CHK-033).

Root-gate repair task (2026-12-04):

The three failing root gates were re-diagnosed to local-machine causes,
not repository defects, and repaired with no tracked file changed
(CHK-035 to CHK-044):

- `bun install` restored the local `node_modules` to the committed
  `bun.lock` (138 packages; `bun.lock` itself unchanged) → root
  `typecheck`: **23/23 packages pass** (CHK-035, CHK-036, CHK-042).
- A leftover untracked `apps/eve/` (gitignored `.eve`/`.turbo` dev caches
  only, zero tracked files; every eve script targets `apps/harness`)
  aborted the checkers' package discovery at the first sorted candidate,
  so every app resolved to the root package: the manifest blocker, all 37
  mobile `frontend-form-owner` findings and the 38 ghostinit highs were
  downstream artifacts of that truncation → moved to a temp backup;
  `check-frontend-ownership` now passes (1336 files) and
  `ghostinit check --json` now returns success with **zero findings**
  (CHK-037 to CHK-039).
- A six-day-old gitignored `apps/web/.next` still referenced the deleted
  `src/app/storage` route → moved to a temp backup; web typecheck now
  passes with **no errors in 804 files** (CHK-040, CHK-041).
- Full re-runs: root `lint:all` **passes end to end**, root `test`
  **11/11 workspaces, 0 fail** (1 skipped live Groq smoke), and the
  closing `git status` matches CHK-034 exactly (CHK-042 to CHK-044).
- Follow-up verification that the `apps/eve` move broke nothing else: the
  only surviving references are historical `.ghostinit/state.json`
  ledgers and these tracking docs; every executable path targets
  `apps/harness`. `ghostinit sync --check --json` returns
  `"inSync": true`, and `bun run eve:build` builds the Eve server from
  `apps/harness` to `apps/harness/.output` without rewriting any tracked
  file (CHK-045 to CHK-047).

Publication/provenance task (2026-12-04):

- Pre-implementation inspection of the approved G-01/R-08 sources and the
  reusable graph utilities: CHK-048, passed.
- Focused evidence-provenance tests: **22 pass, 0 fail, 80 assertions**
  (CHK-049, CHK-056).
- Full `@repo/modules` suite: **176 pass, 0 fail, 956 assertions** across
  14 files (CHK-054, CHK-059).
- `@repo/modules` typecheck: **no type errors in 153 files** (CHK-050,
  CHK-055, CHK-058).
- `@repo/modules` lint: **pass**; the first run failed on one
  `unicorn(no-useless-spread)` finding in the new validator, which was
  repaired (CHK-051, CHK-053, CHK-057).
- `@repo/modules` format:check: **pass** after formatting the two new
  files (CHK-052, CHK-057).
- Root `typecheck`: **23 of 23 packages pass** (CHK-060).
- Root `format:check`: **25 of 25 tasks pass** (CHK-061, CHK-068).
- Root `lint:all`: **passes end to end**, including frontend ownership
  (1338 maintained files) and turbo typecheck (CHK-062).
- Root `test`: **11 of 11 workspaces pass**, 0 failed (1 skipped live Groq
  smoke) (CHK-063).
- `ghostinit check --json`: **success, zero findings** (CHK-064).
- `ghostinit sync --check --json`: **`"inSync": true`** (CHK-065).
- Root `build`: **passes** (web, mobile and Eve). The build rewrote the
  generated `apps/web/next-env.d.ts`; it was restored with `git checkout`
  (CHK-066, CHK-067).
- Closing `git status`: only the intended files plus the two pre-existing
  benchmark modifications (CHK-069).

Evidence-audit task (2026-12-04):

- Pre-implementation inspection of the approved R-11/R-12 sources, the
  RS-05 fixture, the reason codes and the implemented authority-overlap
  model: CHK-070, passed.
- Focused evidence-audit tests: the first two runs failed on a fixture
  bug and a category-taxonomy mismatch, both repaired by reading the
  failures (CHK-071, CHK-072); the final run is **32 pass, 0 fail, 161
  assertions** (CHK-073).
- Full `@repo/modules` suite: **208 pass, 0 fail, 1117 assertions** across
  15 files (CHK-074).
- `@repo/modules` typecheck: **no type errors in 157 files** (CHK-075);
  lint: **pass** (CHK-076); format: **pass** after formatting the four
  new/edited reasoning files (CHK-077).
- `ghostinit check --json`: the first run **FAILED** on one HIGH
  `capability-cross-import` finding caused by this change's initial
  `@repo/services/retrieval/authority` import (CHK-078). Repaired by
  moving the claim-scope vocabulary to `@repo/contracts` and re-exporting
  it from `authority.ts`; contracts and services typecheck clean and the
  services suite still passes 145/145 through the unchanged surface
  (CHK-079). Re-run: **success, zero findings** (CHK-080).
- `ghostinit sync --check --json`: **`"inSync": true`** (CHK-081).
- Root `lint:all`: **passes end to end**, including frontend ownership
  (1342 maintained files) and the server-only boundary (CHK-082).
- Root `format:check`: **25 of 25 tasks pass** after formatting the
  edited services file (CHK-083).
- Root `typecheck`: **23 of 23 packages pass** (CHK-084).
- Root `test`: **11 of 11 workspaces pass**, 0 failed (1 skipped live
  Groq smoke) (CHK-085).
- Root `build`: **passes** (web, mobile and Eve). The build rewrote the
  generated `apps/web/next-env.d.ts`; it was restored with `git checkout`
  (CHK-086, CHK-087).
- Closing `git status`: only the intended files plus the two pre-existing
  benchmark modifications (CHK-087).

Deterministic-conclusion task (2026-12-04):

- Pre-implementation inspection: the adopted V-01…V-12 definitions and
  must-not clauses, R-13/R-01/R-02, the U-01…U-09 register, the exact
  verdicts and codes the three validators emit, and a repo-wide search
  confirming no existing conclusion or verdict engine: CHK-088, passed.
- Focused conclusion tests: the first run **failed 2 of 27** on two
  fixture/assertion defects found by reading the failures — the no-leak
  assertion covered the preserved caller input instead of the derived
  surface, and the depth fixture hit the R-04 allowlist clause before the
  depth clause (CHK-089). Both were repaired without weakening any
  assertion; the final run is **27 pass, 0 fail, 161 assertions** —
  including the required repeated-run determinism test: five runs over
  the same supported input plus a rebuilt deep-equal input all serialize
  identically, and the conflict and abstention branches repeat
  byte-identically too (CHK-090, CHK-091).
- Full `@repo/modules` suite: **235 pass, 0 fail, 1247 assertions**
  across 16 files (CHK-092).
- `@repo/modules` typecheck: **no type errors in 159 files** (CHK-093);
  lint: first run **failed on two unused imports** in the new test file,
  removed; re-run **pass** (CHK-094, CHK-095); format: **pass** after
  formatting the new files (CHK-096).
- Root `typecheck`: **23 of 23 packages pass** (CHK-097).
- Root `format:check`: **FAILED, 24 of 25 tasks** — only `@repo/benchmark`
  fails, on four `runs/` artifacts (`retrieval-baseline.json`,
  `retrieval-metrics.json`, `PROVISIONAL_BASELINES.json`,
  `PROVISIONAL_BASELINES.md`) that the project owner's own concurrent
  benchmark work newly un-ignored via a staged `.gitignore` edit during
  this session. The files are user-owned and in flight; this task did not
  touch them. Every package this change touched passes
  (`@repo/modules`, `@repo/contracts`, `@repo/services`)
  (CHK-098).
- Root `lint:all`: **passes end to end**, including frontend ownership
  (1344 maintained files) and the server-only boundary (CHK-099).
- Root `test`: **11 of 11 workspaces pass**, 0 failed (1 skipped live
  Groq smoke) (CHK-100).
- `ghostinit check --json`: **success, zero findings**;
  `ghostinit sync --check --json`: **`"inSync": true`** (CHK-101).
- Root `build`: **passes** (web, mobile and Eve). The build rewrote the
  generated `apps/web/next-env.d.ts`; it was restored with `git checkout`
  (CHK-101, CHK-102).
- Closing `git status`: this task's files plus the user's staged
  benchmark work, which is listed separately and untouched (CHK-102).

Independent final audit (2026-12-04):

- Fresh re-execution of the four reasoning suites: **102 pass, 0 fail, 452
  assertions, 4 files** (CHK-103).
- Fresh full `@repo/modules` suite: **235 pass, 0 fail, 1247 assertions,
  16 files**; package typecheck (159 files), lint and format pass
  (CHK-104). Contracts (6 files) and services (169 files; 145 tests, 378
  assertions) re-verified clean (CHK-105).
- Documentation citations verified exact against the sources; one
  recorded error found and corrected (Entry 10 asserted 161 assertions;
  the conclusion suite's actual count is 130) (CHK-106, CHK-107).
- Root `typecheck` (23/23), `lint:all` (frontend ownership 1344 files),
  `test` (11/11), `ghostinit check --json` (zero findings) and
  `ghostinit sync --check --json` (in sync) re-run and pass (CHK-108).
- Root `format:check`: **24 of 25** — only `@repo/benchmark` fails, on
  the owner's four staged artifacts (CHK-109).
- CI-stage equivalents: `bun install --frozen-lockfile` clean;
  `audit:lock` passed; `audit:dependencies` **FAILED** on the
  pre-existing `dompurify:GHSA-hrxw-jjj6-2g2j` HIGH advisory, and
  `security:fix --dry-run` itself errored — owner decision required
  (CHK-111); retrieval gate **passed** (50 questions, CHK-112);
  `db:verify` **passed** against the running pinned image (CHK-113).
- CI root formatter (`oxfmt --check .`): five workspace markdown
  documents failed; formatted with `oxfmt --write tooling/rules`, now
  passing (CHK-110). The owner's four benchmark artifacts still fail it
  and were not touched.
- Containers stage not run locally: it deletes `node_modules` across the
  repository and mutates `package.json`'s prepare hook — destructive on a
  development machine; its inputs are untouched by this workstream.
- Corrected countersignature record (2026-12-05): the manifest was re-read,
  the stale `awaiting_manual_review` wording was corrected, and Person 1
  re-signed the record; fresh `packages/api` (228 pass / 1202 assertions
  on the rebased tree) and `packages/modules` (299 pass / 1470 assertions)
  runs, root
  `oxfmt --check .`, `format:check` and `lint:all` pass (CHK-122).

Remote CI run `47510587693` (commit `82a7795`, 2026-12-05) is 7/8 green.
The only failure is the GHCR publish step (`error from registry: denied`);
the image build, layer upload, dependency graph, runtime boundary, tests
and build jobs pass. The package-access cause is recorded in §10.

## 10. Known limitations

- The folder name `rules` is a project-owner decision that deviates from
  the `*-lab` naming of the other `tooling/` folders (`cleaning-lab`,
  `embedding-lab`, `collection-lab`).
- The folder is not registered in the root `package.json` workspaces (the
  same pattern as `tooling/embedding-lab/` and `tooling/storage_lab/`), so
  turbo tasks do not cover it. Registering it would modify a tracked file
  and is a separate approval decision.
- "adem" is not verifiable from the repository (CHK-002, CHK-003).
- The rule-engine brief is not in the repository. The graph-adapter brief is
  referenced at `docs/reasoning-evaluation.md:660`, but no brief document
  is committed.
- The scoped path, publication/provenance, evidence-audit validators, the
  deterministic conclusion engine, the runtime evidence bundle, citation
  validation and the LLM explanation step are implemented. Query-pattern
  classification (V-10) remains unimplemented. Every verdict label
  in `docs/reasoning-evaluation.md` §3 is approved for scenario use only
  under the 2026-12-04 owner override; the engine quotes them as adopted, it
  does not promote the scenarios. Scoring is enabled, and the 2026-12-09 run
  is a 12/12 score against the pinned artifact.
- The pure modules are wired through
  `packages/api/src/adapters/retrieval/graph-reasoning.ts` and exercised
  against a live `kg-v1` Neo4j graph. The bundle reader supplies real build
  edge counts, a real registry chain and a real path; the live verifier
  reaches V-01. The 2026-12-05 approved evidence subset supplied live text-span
  records (30 returned for the dose-form probe) and 3,344 published `MENTIONS`
  edges. The current pinned registry projection carries no approved mention
  edges, and the scenario manifest records that difference. The full R-08 span
  fields still need a reader/adapter change before every text claim can be
  verified end to end.
- The conclusion engine assigns only V-01, V-03, V-07, V-08, V-09 and
  V-11. V-02 needs the truncation contract (U-01), V-04/V-05 the
  ambiguity behaviour (U-02), V-06 the R-14 semantics, and V-10 the
  query-pattern classification layer. V-12 is a fallback reason rather than
  a conclusion verdict: the runtime output validator and the conversational
  citation guard reject out-of-bundle ids (R-09/R-10) without assigning V-12.
  Abstention carries `verdict: null` because no abstention
  label was adopted (U-04); it is required behaviour, not a new label.
- The conclusion precedence (path failure, then absence, then conflict,
  then the claim-basis rules, then supported) is an engine ordering over
  the approved rules, documented in `conclusion.ts`; when several rules
  could apply, the trace still carries every validation result, so no
  result is hidden by the ordering.
- The engine performs no independent association check between the submitted
  path and the asserted claims (for example, that the claim's product is the
  path's endpoint). The bundle assembler builds the evidence from the path and
  the registry chain, but no approved rule defines a separate invariant, so
  inventing one here would be unsupported. The live bundle test is the current
  integration check.
- Conflict comparability uses raw exact string inequality on the claim
  value. No case folding, numeric tolerance, normalization or unit
  comparison is applied, because none is approved; two claims that differ
  only in formatting are therefore not reported as a conflict. This is a
  conservative floor, not a resolution rule.
- The conflict-review shape (`blockedConflicts`) is a failure report with
  `verdict: null`, required so a disagreement with incomplete provenance
  is neither dropped nor resolved. It is not a new verdict label, and no
  verdict is invented for it (U-04).
- The audit's claim input (`EvidenceClaimInput`) is a validator model
  assembled from the R-08 fields and the R-12 evidence requirements. The
  runtime bundle now produces it, with stable evidence ids and edge
  references; the LLM citation contract that consumes those ids is still
  Person 3/4 work.
- The published evidence reader (`graph-evidence.ts:37-43`) returns only
  `evidenceId`, `artifactId`, `quote` and `entityId`, so the R-08
  text-span fields (offsets and quote hash) cannot yet be verified from a
  live read; an adapter must select them first.
- The candidate importer writes `unpublished/pending/quarantined` plus
  `schemaVersion = kg-v1` on every `:Evidence` node and `HAS_EVIDENCE`
  edge. The approval-gated `retrieval:graph:publish` step promotes an
  approved run to `published/approved/promoted`; readers gate the
  attachment lifecycle, and `HAS_EVIDENCE` is not one of the nine `kg-v1`
  structural edge types. The validator still gates the attached
  `GraphEntity`; no publication approval has been invented.
- No adopted verdict exists for insufficient provenance beyond publication
  failure, so those issues report `verdict: null` (U-04) instead of a
  label.
- This workspace's markdown is covered by the CI static-analysis root
  formatter step (`bunx --no-install oxfmt --check .` runs at the
  repository root and reaches `tooling/rules/`). Run
  `bunx --no-install oxfmt --write tooling/rules` after editing these
  documents, or the pushed CI fails (caught and repaired by the final
  audit, CHK-110).
- The CI supply-chain stage was red at audit time on the pre-existing
  `dompurify:GHSA-hrxw-jjj6-2g2j` HIGH advisory. The root
  `dompurify@3.5.0` override and lock re-attestation cleared it;
  `audit:lock` and `audit:dependencies` now pass, and the supply-chain job
  is green in the current run. The remaining red job is the GHCR publish,
  not the dependency audit.
- The 2026-12-05 CI run `47510587693` is 7/8 green. The only failure is
  `Publish the production image to GitHub Container Registry` with
  `error from registry: denied`: the image builds and its layers upload,
  but the manifest write is rejected. The package is public with no tagged
  versions, and the stored git credential is a collaborator account rather
  than the repository owner. This is a package-access/permission issue,
  not a code or test defect.
- Remote CI runs could not be observed at first (no `gh` CLI; the first
  API attempt failed), so CI verification was done by executing the
  workflow's stage commands locally; the GitHub API then became
  reachable and the pushed run was watched to completion (run #119,
  recorded above). The containers stage is excluded locally because it
  is destructive on a development machine; it passed remotely.
- The root repository gates failed on 2026-12-04 for local-machine
  reasons (a stale untracked `apps/eve/` dev-cache directory truncating
  the checkers' package discovery, a stale gitignored `apps/web/.next`
  cache, and a stale local `node_modules`), not repository defects. They
  were repaired the same day without changing any tracked file
  (CHK-035 to CHK-044) and now pass; see §9. The stale caches were moved
  to
  `C:\Users\SERVEUR\AppData\Local\Temp\opencode\{apps-eve,web-next}-backup-2026-12-04`
  and can be deleted once nothing else needs them.
- The scenario rows remain `real_source_derived_pending_live_verification` as
  a data-status marker, even though the labels are `approved_with_owner_override`
  under the recorded 2026-12-04 project-owner override.
  `reasoning:scenarios:verify` passes against the pinned `d13453fd…` artifact
  (48 facts, 486 properties, 0 fact-level failures; CHK-140). The earlier
  `6225e7…` artifact and the 2026-12-05 `f3cb1dd6…` rebuild (four `SANTE_MSP`
  `authorityLevel` checks, 2 vs 1) are historical results, not the current
  artifact. Scoring is enabled and the 2026-12-09 run scores 12/12 scenarios
  and 13/13 labels against the pinned artifact; the manual review protocol is
  still unsigned (`manifest.json`).
- The 2026-12-04 architecture analysis was a static source read. The same-day
  graph work added an executed live Neo4j check, an evidence-bundle check and a
  document-edge check; PostgreSQL was also queried for the document import.
  Statements about the harness or LLM runtime remain source-derived.
