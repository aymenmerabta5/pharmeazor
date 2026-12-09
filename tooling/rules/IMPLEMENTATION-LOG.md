# Implementation log — Person 1 workspace

Chronological record of the Person 1 workstream. Statuses follow
README.md §1; every referenced check has its actual result recorded in
[`TEST-RESULTS.md`](./TEST-RESULTS.md).

| Date       | Entry | Work                                                           | Status      |
| ---------- | ----- | -------------------------------------------------------------- | ----------- |
| 2026-12-03 | 1     | Repository inspection for the workspace location               | VERIFIED    |
| 2026-12-03 | 2     | Existence check: no equivalent workspace or tracking documents | VERIFIED    |
| 2026-12-03 | 3     | Workspace created: `tooling/rules/` + three tracking documents | VERIFIED    |
| 2026-12-04 | 4     | Repository analysis of the reasoning-engine surfaces           | VERIFIED    |
| 2026-12-04 | 5     | Reasoning rules specification defined (open register)          | IN PROGRESS |
| 2026-12-04 | 6     | Graph path validation implemented and tested                   | TESTED      |
| 2026-12-04 | 7     | Root-gate failures diagnosed and repaired (local causes)       | VERIFIED    |
| 2026-12-04 | 8     | Publication status and evidence-provenance validation          | TESTED      |
| 2026-12-04 | 9     | Missing, incomplete and conflicting evidence detection         | TESTED      |
| 2026-12-04 | 10    | Deterministic conclusions and verdict generation               | TESTED      |
| 2026-12-04 | 11    | Independent final audit of the whole workstream                | VERIFIED    |
| 2026-12-04 | 12    | Person 1 decisions on Q4, U-04 and U-09                        | VERIFIED    |
| 2026-12-05 | 13    | Fresh Person 1 countersignature for the 2026-12-05 U-09 change | VERIFIED    |
| 2026-12-05 | 14    | Corrected U-09 countersignature record                         | VERIFIED    |

## Entry 1 — repository inspection for the workspace location

Read the repository root and `tooling/`, `docs/` (including
`docs/reasoning-evaluation.md`, `docs/KG.md`, `docs/archive/README.md`),
the retrieval source trees (`packages/modules/src/retrieval/kg/`,
`packages/api/src/adapters/retrieval/`,
`packages/api/src/workers/retrieval/`, `packages/services/src/retrieval/`)
and the collection lab, then named `tooling/retrieval-lab/` (README,
`eval/reasoning-scenarios/`). The reasoning artifacts now live in
`tooling/rules/`; `tooling/collection-lab/` kept only the collection stage.
Searches: CHK-001 to CHK-006. Established: dedicated offline workspaces
live under `tooling/`; work is organized by domain, never by person; no
reasoning workspace or person-named folder exists. The evidence report was
delivered to the project owner, who approved the location and chose the
folder name `rules`.

## Entry 2 — existence check

CHK-007 and CHK-008: no `rules` folder or file anywhere in the repository,
and no implementation-log / test-results / worklog / tracking document.
CHK-009 baseline `git status`: two pre-existing modified files
(`packages/benchmark/data/v1/retrieval-trace.jsonl`,
`packages/benchmark/runs/retrieval-baseline.json`), no untracked
`tooling/rules/`. No equivalent workspace or documentation exists, so the
creation step is not a duplicate.

## Entry 3 — workspace creation

Created `tooling/rules/` containing `README.md`, `IMPLEMENTATION-LOG.md`
and `TEST-RESULTS.md`. No existing file was modified, nothing was
installed, and no reasoning-engine code was written. Verification passed:
CHK-010 (read-back of all three files, intended content confirmed) and
CHK-011 (post-creation `git status --porcelain -uall`: exactly the three
new untracked `tooling/rules/` files; the two pre-existing modified files
from CHK-009 unchanged; no tracked file modified).

## Entry 4 — repository analysis of the reasoning-engine surfaces

Read the graph schema and builder
(`packages/modules/src/retrieval/kg/graph/`), the published-graph reader
and bridges (`packages/api/src/adapters/retrieval/graph*.ts`), the
publication gate (`kg/population/graph-publication.ts`), the
approval-gated importer (`packages/api/src/workers/retrieval/graph-import.ts`,
`apply-registry-graph.ts`), the authority/conflict module
(`packages/services/src/retrieval/authority.ts`), the provenance schema
(`packages/database/src/schema/retrieval.ts`) and workers, the agent tools
(`apps/harness/agent/tools/`), the offline citation validator
(`packages/benchmark/src/evaluation/grounding.ts`), and the test suites.
Negative searches: CHK-013 to CHK-016; builder warning-code confirmation
CHK-017. Findings recorded with file/line evidence in
[`ARCHITECTURE-ANALYSIS.md`](./ARCHITECTURE-ANALYSIS.md); read-back
verification CHK-018 passed. Verdicts: schema, builder, publication gate,
provenance layers and the one-hop reader IMPLEMENTED; missing-evidence and
conflicting-evidence handling PARTIALLY IMPLEMENTED; reasoning, verdict
generation and runtime citation validation NOT FOUND. No application code
was modified and nothing was implemented.

## Entry 5 — reasoning rules specification

Defined the rule-based reasoning rules in
[`REASONING-RULES.md`](./REASONING-RULES.md) from normative sources only:
governing constraints G-01…G-11 (`AGENTS.md`, `docs/KG.md`, implemented
code), verdict vocabulary V-01…V-12 and reason codes RC-01…RC-04 adopted
by Person 1 on 2026-12-04 (eight clarification answers: the label set, Q1,
Q2, Q3, Q5, Q6, Q8, Q11), and reasoning rules R-01…R-14 each traced to its
source with the required fields. Gaps are recorded as UNDEFINED
(U-01…U-08) instead of filled by invention; no medical rule, relationship
type, publication status, confidence threshold or verdict category was
invented. Also corrected a count error in ARCHITECTURE-ANALYSIS.md
(12 candidate labels, not 13). Checks: CHK-020 to CHK-022 (existence
check, AGENTS.md citation lines, read-back). No application code was
modified; nothing was implemented. The specification is IN PROGRESS: the
UNDEFINED register and project-owner review approval remain open.

## Entry 6 — graph path validation

Implemented the approved path rules as a pure validator in
`packages/modules/src/retrieval/reasoning/path-validation.ts`, exported
through `packages/modules/src/retrieval/reasoning/index.ts` and the
existing retrieval barrel. The validator reuses the existing graph
contract instead of duplicating it:

- `validateGraphBatch` for node/edge schema, endpoint-pair, label,
  self-loop, duplicate and canonical-id checks;
- `GRAPH_EDGE_ENDPOINTS` and `GRAPH_ID_PREFIX` as the source of truth for
  relationship and identity rules;
- `isPublishedGraphRecord` for the published/approved/promoted gate;
- `GraphNode`/`GraphEdge` as the input records, so the original graph
  evidence is returned unchanged in `path` and in each `steps[]` entry.

Implemented rules: R-04 (forward schema direction; reverse only for
`HAS_PRODUCT`, `CONTAINS_SUBSTANCE`, `CLASSIFIED_AS`; provenance-only
`REGISTERED_IN`, `PUBLISHED_BY`, `AUTHORIZATION_HOLDER` cannot connect
further segments), R-05 (`maxDepth` 2 and the `kg-v1` depth policy exposed
in every result; deeper paths return `unsupported_depth`), and R-07
(publication, relationship/direction, allowlist, depth and identity
clauses, returning the first failing clause). The query-pattern
classification layer named by R-04 is not implemented because no named
patterns are approved; the validator enforces the approved edge-level
direction policy.

Tests: `packages/modules/tests/retrieval-reasoning-path-validation.test.ts`,
21 tests covering valid direct and multi-hop paths, all three approved
reverse patterns, missing node/relationship, a relationship that does not
join consecutive nodes, unpublished node/edge, disallowed reverse
direction, provenance connector rejection, terminal provenance edges,
invalid endpoint pair, unknown edge type, label mismatch, depth overflow,
non-canonical identity and missing required properties. Results: 21 pass,
0 fail; full `@repo/modules` suite 154 pass, 0 fail. Package typecheck,
lint and format checks pass. Root `format:check` passes; root `typecheck`,
`lint:all` and `ghostinit check` fail on pre-existing unrelated findings
recorded in TEST-RESULTS.md. Status is TESTED, not VERIFIED: no live
`kg-v1` graph or adapter integration was exercised.

## Entry 7 — root-gate repair

Investigated the three failing root gates recorded by Entry 6 (root
`typecheck`, root `lint:all`, `ghostinit check`). All three had
local-machine causes; none is a repository defect and none is visible on
CI:

1. `@repo/benchmark` typechecked with TS2307 for `drizzle-orm` and
   `@repo/database`. Both are declared in
   `packages/benchmark/package.json` and present in the committed
   `bun.lock`; only the local `node_modules` was stale. `bun install`
   restored 138 packages and changed no tracked file.
2. The `apps/eve/package.json` blocker, the 37 mobile
   `frontend-form-owner` findings and the 38 ghostinit highs shared one
   cause: `apps/eve/` existed locally with only gitignored `.eve` and
   `.turbo` caches and no `package.json`. `discoverPackages`
   (`scripts/lib/frontend-ownership.cjs:516-603`) processes workspace
   candidates in sorted path order and aborts on the first manifest
   failure, and `apps/eve` sorts first; every later workspace
   (`apps/harness`, `apps/mobile`, `apps/web`, all `packages/*`) then
   resolved to the root package, so the checker's Expo exemptions
   (`:3255-3261`, `:3319-3325`) and platform detection (`:3738-3739`)
   never applied. The directory has zero tracked files
   (`git ls-files apps/eve` is empty; `.gitignore:23-24`) and every eve
   script targets `apps/harness`; it was moved to a temp backup, not
   deleted.
3. `web` typecheck failed on `.next/types/validator.ts` referencing the
   deleted `src/app/storage` route: a six-day-old gitignored
   `apps/web/.next` cache. Moved to a temp backup; web typecheck then
   passed with no errors in 804 files.

Verification after the repair: root `lint:all` passes end to end
(architecture, frontend ownership with 1336 maintained files, RTL,
animations, server-only, turbo typecheck 23/23 packages);
`ghostinit check --json` returns `success: true` with zero findings; root
`test` passes 11/11 workspaces with 0 failures (1 skipped live Groq
smoke). No tracked file changed; the closing `git status` matches the
CHK-034 file set exactly. Checks: CHK-035 to CHK-044.

Follow-up verification confirmed the move broke nothing else. A
repository-wide search found only historical `.ghostinit/state.json`
entries and these tracking documents mentioning `apps/eve`; every
executable reference (root eve scripts, `eveRoot: "../harness"`, the
`pharmeazor-eve` workspace in `bun.lock`, CI and the Dockerfile) targets
`apps/harness`. `ghostinit sync --check --json` reports
`"inSync": true`, and `bun run eve:build` builds the Eve server from
`apps/harness` to `apps/harness/.output` without rewriting a tracked
file. Checks: CHK-045 to CHK-047.

## Entry 8 — publication status and evidence provenance

Implemented the approved publication gate (G-01) and per-claim provenance
contract (R-08) as a pure validator in
`packages/modules/src/retrieval/reasoning/evidence-provenance.ts`, exported
through the reasoning barrel. It reuses the existing graph contract instead
of duplicating it:

- `isPublishedGraphRecord` and `GRAPH_PUBLISHED_RECORD` for the exact
  published/approved/promoted triple on every node, edge and attached
  entity;
- `validateGraphBatch` for schema, endpoint-pair, label, duplicate and
  canonical-id checks (writer-set `id`/`buildId`/`updatedAt` metadata is
  stripped for this structural pass, so applied graph rows are not falsely
  rejected);
- the existing `sha256` helper for the exact `quoteSha256` check.

Supported provenance kinds are exactly the two adopted by R-08:
`registry_fact` and `text_span`. A registry fact must carry the build id
and artifact hash, the product's canonical `productKey`, and a published
`REGISTERED_IN` chain to `Source {sourceId, authorityLevel}`. A text span
must carry `artifactId`, a non-empty exact `quote`, local and document
offsets with equal lengths, and a `quoteSha256` equal to `sha256(quote)`.
Every missing or unusable field is returned as an explicit issue with the
missing field names; the input is kept unchanged for traceability. An
unapproved kind is rejected at runtime.

Publication failure maps to the adopted `excluded_unpublished` verdict
(V-08) and `filtered_by_publication_gate` reason code (RC-03). Missing
provenance has no adopted verdict, so those issues carry `verdict: null`
(U-04) instead of an invented label.

Tests: `packages/modules/tests/retrieval-reasoning-evidence-provenance.test.ts`,
22 tests covering the RS-01 registry fact, the RS-02 two-hop composition,
the RS-06 unpublished edge, applied rows with writer metadata, missing
build identity, malformed hashes, missing `REGISTERED_IN`, missing
authority level, source/product mismatch, missing product key, invalid
endpoints, valid and missing text spans, offset and hash failures,
unpublished or missing attachment, and an unsupported kind. Results:
22 pass, 0 fail; full `@repo/modules` suite 176 pass, 0 fail (14 files).
Package typecheck (153 files), lint and format checks pass. Root
`typecheck` (23/23), `format:check` (25/25), `lint:all`, `test` (11/11),
`build`, `ghostinit check --json` (zero findings) and
`ghostinit sync --check --json` (`"inSync": true`) pass. The generated
`apps/web/next-env.d.ts` rewritten by the build was restored. Checks:
CHK-048 to CHK-069.

Status is TESTED, not VERIFIED: no live `kg-v1` graph or adapter
integration was exercised. The `:Evidence`/`HAS_EVIDENCE` lifecycle gap is
recorded as U-09, and the published reader does not yet return the full
span fields. Verdict assignment, evidence bundles, citation validation and
adapter integration remain unimplemented.

## Entry 9 — missing, incomplete and conflicting evidence detection

Implemented the approved missing-evidence representation (R-11) and
conflicting-evidence representation (R-12) as a pure audit in
`packages/modules/src/retrieval/reasoning/evidence-audit.ts`, plus the
shared lifecycle classification in `reasoning/publication.ts`. Both are
exported through the reasoning barrel. Nothing was invented to fill the
open decisions: no conflict resolution, no completeness threshold, no
source priority, and no new verdict label.

Missing evidence (`detectMissingReasoningEvidence`):

- V-03 `not_recorded` with RC-01 `edge_type_unpopulated` when the build
  emits no edge of the requested type, and RC-02 `edge_not_present` when
  the type is populated but no edge matches. The build edge counts are a
  required input; a missing count is reported as `missing_build_edge_count`
  instead of being read as zero, because a scoped sample cannot prove a
  type is unpopulated.
- V-08 `excluded_unpublished` with RC-03 `filtered_by_publication_gate`
  plus the filtered count when every matching candidate carries a complete
  but unpublished lifecycle triple. No unpublished property is returned.
- A missing or unrecognized lifecycle triple is not a publication
  decision: it is reported as unverifiable with `verdict: null` (U-04),
  and it is counted separately from the filtered count. Mixed excluded
  and unverifiable candidates get an `unverifiable_candidates` issue with
  both counts and no verdict.
- Absence is never presented as a negative fact, and a missing requested
  entity gets `missing_entity` with no verdict at all.

Conflicting evidence (`auditReasoningEvidenceClaims`):

- Two or more published claims with the same medicine, section, claim
  scope and field but different values are reported as V-07 `conflict`
  with every claim's source, authority level, row reference, observation
  state, observed timestamp and evidence ids. `winner` and `resolution`
  are `null`. No source-precedence rule is applied; the implemented
  `findAuthorityOverlaps` helper is deliberately not reused because it
  requires different authority levels and returns a preferred chunk, and
  ranking sources is not part of the adopted rule. A disagreement between
  two claims of the same source and authority is still reported.
- Claims are comparable only per the implemented overlap conditions: the
  catch-all section `other` and the empty section are not claims, and the
  claim scope comes from the caller or the shared `claimScopeForSource`
  mapping. Values are compared with raw exact inequality; no folding,
  tolerance, averaging or voting exists anywhere in the module.
- A disagreement whose claims do not meet the R-08/R-12 requirements is
  not assigned V-07. It is kept as a conflict review with `verdict: null`,
  `winner: null`, `resolution: null`, its blocking issues, and every claim
  retained unchanged — so no conflicting evidence is silently removed and
  no resolution is invented. Unpublished claims are excluded from
  conflict detection per R-12 and reported as V-08 themselves.

Incomplete and unverifiable evidence: an item is incomplete only when a
required R-08 field is absent, unverifiable when a field exists but fails
its check (hash mismatch, invalid offsets, contradicting source
association), excluded only on an explicit publication failure, and
missing when the claim carries no evidence at all. These five states are
validation statuses, not verdict labels. Every input, id and source
association is preserved unchanged in the result.

The first `ghostinit check --json` run failed on one HIGH
`capability-cross-import` finding: the audit initially imported
`@repo/services/retrieval/authority` directly. Reading the pinned checker
showed the services retrieval barrel is `server-only`, so the fix was to
move the claim-scope vocabulary (`ClaimScope`, `claimScopeForSource`,
`NON_CLAIM_SECTIONS`) into `packages/contracts/src/retrieval-claim-scope.ts`
— the one dependency-free package both sides already import — and
re-export it from `authority.ts`, leaving the services public surface
unchanged. The finding was repaired, not suppressed.

Tests: `packages/modules/tests/retrieval-reasoning-evidence-audit.test.ts`,
32 tests covering the adopted vocabularies, the claim with no evidence,
RC-01/RC-02 with real build counts, the missing and invalid build counts,
the RS-06 unpublished candidate with a leaked-property assertion, the
unverifiable and mixed lifecycle cases, the missing entity, the found
edge, incomplete and unknown requests, missing claim source/authority/row,
missing build identity, missing text-span fields, missing evidence id,
the RS-05 conflict with both claims and no winner, the same-source
disagreement, agreeing values, incomparable fields/sections/scopes, the
unpublished claim exclusion, the two blocked-conflict reviews, the quote
hash mismatch, the invalid scope, the incomplete and invalid lifecycle,
the contradicting item source, and traceability preservation. The first
two runs failed on a fixture bug and a taxonomy mismatch and were
repaired (CHK-071, CHK-072); the final run passes 32/32 with 161
assertions. Full `@repo/modules` suite: 208 pass, 0 fail, 15 files.
Root `typecheck` (23/23), `format:check` (25/25), `lint:all`, `test`
(11/11), `build`, `ghostinit check --json` (zero findings) and
`ghostinit sync --check --json` (`"inSync": true`) pass. The generated
`apps/web/next-env.d.ts` rewritten by the build was restored. Checks:
CHK-070 to CHK-087.

Status is TESTED, not VERIFIED: the audit is a pure model over
constructed records with the real RS-05/RS-06 fixture shapes and the real
DOLIPRANE product id; no live `kg-v1` graph, adapter or runtime evidence
bundle feeds it. The conflict-review shape is a failure report required by
"report the conflict without inventing a resolution", not a new verdict.
Verdict assignment, evidence-bundle output (R-10), citation validation and
adapter integration remain unimplemented.

## Entry 10 — deterministic conclusions and verdict generation

Implemented the approved deterministic verdict assignment (R-13) with the
supported (R-01) and not-recorded (R-02) conclusion rules composed in, as
the pure engine
`packages/modules/src/retrieval/reasoning/conclusion.ts`
(`evaluateReasoningConclusion`), exported through the reasoning barrel.

The verdict vocabulary is quoted, not invented:
`REASONING_VERDICTS` carries exactly the twelve labels adopted by Person 1
from `docs/reasoning-evaluation.md:94-107`, with
`REASONING_VERDICT_IDS` (V-01…V-12) in the same order, so no verdict
outside the adopted vocabulary can be emitted. No confidence score or
threshold exists anywhere in the repository and none was introduced.

The engine validates three inputs up front, so the trace is always
complete and uncertainty is never hidden:

- the submitted reasoning path, through `validateReasoningPath`
  (R-07: G-01 publication, G-05 endpoints, R-04 allowlist, R-05 depth,
  G-09 identity);
- an optional absence check, through `detectMissingReasoningEvidence`
  (R-11: RC-01/RC-02 from real build counts, RC-03 gate exclusions, no
  leaked properties);
- the asserted claims, through `auditReasoningEvidenceClaims`
  (R-08 provenance, R-12 conflicts, conflict reviews for unproven
  disagreements).

It then assigns the verdict by a fixed, documented precedence: a path
failure with an adopted verdict (V-08/V-09/V-11/V-03) propagates with its
reason code (RC-03/RC-04/RC-02); an absence verdict assigns V-03 (R-02,
requiring the build identity R-02 names as a required input) or V-08
(R-11); a verified conflict assigns V-07 (R-12, both claims kept, no
winner); a basis whose claims all fail the gate assigns V-08; a valid
path plus complete claims with no conflict assigns V-01 (R-01).
Everything else — an undecidable absence check, a blocked conflict
review, a partially gated basis, incomplete or unverifiable evidence,
complete claims without a path — abstains: `verdict: null`,
`abstained: true`, with the blocking reasons and the full validation
trace retained (required behaviour per `AGENTS.md:71`; no label invented,
U-04).

Determinism: the engine is pure. It reads no clock, no random source and
no model output; the LLM's approved role is to _explain_ an assigned
verdict afterwards, and that step remains out of scope with R-09/R-10.
The conclusion returns the applied rule, the reason code, the verdict id,
the three full validation results and the unchanged input.

Tests:
`packages/modules/tests/retrieval-reasoning-conclusion.test.ts`, 27
tests: the twelve-label vocabulary lock, the RS-01/RS-02 supported
cases, the required repeated-run determinism (five runs over the same
supported input plus a rebuilt deep-equal input, byte-identical; the
conflict and abstention branches repeat identically), conflict
precedence over supported, the incomplete-claim guard, V-03 with RC-01
and RC-02, the missing-build-identity abstention, the undecidable
absence, V-08 from the absence detector (with a no-leak assertion over
the derived surface), from an unpublished path edge and from an
all-excluded claim basis, the mixed-basis abstention, V-09 with RC-04,
V-11 via an allowlist-conforming three-step path, the structural-defect
abstention, all abstention branches, the recorded-edge-without-claim
abstention, the recorded-edge-plus-claim-and-path supported case, and
trace preservation. The first run failed 2 of 27 on a fixture defect and
a mis-scoped assertion, repaired by reading the failures (CHK-089); the
final run passes 27/27 with 130 assertions. Full `@repo/modules` suite:
235 pass, 0 fail, 16 files. Root `typecheck` (23/23), `lint:all`,
`test` (11/11), `build`, `ghostinit check --json` (zero findings) and
`ghostinit sync --check --json` (`"inSync": true`) pass. Root
`format:check` fails only in `@repo/benchmark`, on four `runs/`
artifacts that the project owner's concurrent benchmark work (a staged
`.gitignore` edit un-ignoring committed run artifacts) newly exposed to
the formatter; those user-owned files were not touched. The generated
`apps/web/next-env.d.ts` rewritten by the build was restored. Checks:
CHK-088 to CHK-102.

Status is TESTED, not VERIFIED: the engine is a pure model over
constructed records shaped by the RS-01/RS-02/RS-03/RS-05/RS-06
scenarios; no live `kg-v1` graph, adapter or runtime bundle feeds it.
V-02, V-04, V-05, V-06, V-10 and V-12 are never assigned because their
derivation paths are UNDEFINED (U-01, U-02) or unimplemented (R-14,
query patterns, R-09/R-10). The LLM explanation step, the runtime
evidence-bundle contract, citation validation and adapter integration
remain unimplemented.

## Entry 11 — independent final audit of the whole workstream

Re-verified every implementation claim against the actual repository
without trusting the tracking documents, and re-executed the relevant
suites and gates. No code was modified. Full per-item evidence with
file, function, test and result for all seventeen audit items is in
[`VALIDATION-REPORT.md`](./VALIDATION-REPORT.md).

Fresh executions: the four reasoning suites (102 pass, 452 assertions),
the full `@repo/modules` suite (235 pass, 1247 assertions), the
contracts and services gates, root `typecheck`/`lint:all`/`test`/
`ghostinit check`/`sync`, the retrieval gate (passed, 50 questions),
`db:verify` (passed against the running pinned image) and
`bun install --frozen-lockfile` (clean).

Findings, all resolved or reported:

- One documentation error: Entry 10 recorded the conclusion suite as
  "27/27 with 161 assertions"; the actual count is 130. Corrected
  (CHK-107).
- One CI-blocking documentation defect: five workspace markdown files
  failed the CI root formatter (`oxfmt --check .` covers
  `tooling/rules/`). Formatted; now passing (CHK-110).
- One pre-existing repository failure outside this workstream:
  `audit:dependencies` fails on the unreviewed HIGH
  `dompurify:GHSA-hrxw-jjj6-2g2j` advisory in the committed graph, and
  `security:fix --dry-run` errors before reporting a plan. No
  dependency or lockfile was changed by this workstream; clearing it is
  an owner decision under the repository's dependency-security policy
  (CHK-111).
- The owner's concurrent benchmark work remains staged and untouched;
  root formatting fails only on those four user-owned artifacts, which
  are excluded from the workstream commit (CHK-109).

Outcome: items 1-10 of the audit (the four validators, the publication
classification, the evidence audit and the conclusion engine) are
IMPLEMENTED, TESTED and now independently VERIFIED. Items 11-12 (R-09/
R-10 runtime claim and citation validation) and integration tests are
NOT STARTED, exactly as the tracking documents state. The workstream was
committed after the audit with the supply-chain failure and the owner's
staged benchmark work explicitly excluded and reported. Checks: CHK-103
to CHK-114.

## Entry 12 — Person 1 decisions on Q4, U-04 and U-09

The project owner (Person 1, adem) countersigned the Person 2 decision on
Q4/U-02 (ambiguity behaviour), countersigned the joint U-09 behaviour
(evidence-attachment lifecycle), and decided U-04: general insufficiency
is not a verdict — no insufficiency label is adopted, and the engine
abstains with `verdict: null` while retaining the blocking reasons.

No code was changed. The decisions were recorded only after the
implemented behaviour was re-verified against fresh runs:

- the local `node_modules` had lost the `packages/modules` `zod` junction
  (a leftover of the earlier security-repair installs; the committed
  lockfile is healthy and CI installs it cleanly), so the tree was
  repaired with `bun install --frozen-lockfile` before any test ran;
- the four reasoning suites pass fresh: 103 pass, 458 assertions,
  including "abstains on incomplete evidence and keeps the issues in the
  trace" and "rejects a text span attached to an unpublished entity";
- the graph reasoning adapter suite passes fresh: 52 pass, 167
  assertions, including "never accepts a substring match" and "returns
  every exact candidate so ambiguity remains visible".

The decisions are recorded in `REASONING-RULES.md` §5/§5.1/§6, README §6/§7,
`VALIDATION-REPORT.md` §6, `docs/reasoning-evaluation.md`, and the scenario
manifest's `decision_record` (Q4 and U-09 now `accepted`;
`signatures.person_1` recorded; `person_1_pending` removed). These contract
decisions did not promote a scenario label, but the manifest is not
`awaiting_manual_review`: it records `status: "manually_reviewed"`,
`scoring: "disabled_by_owner_override"`, and `scenario_approval:
"approved_with_owner_override"` for all 12 scenarios under Person 4's
2026-12-04 owner override. Scoring stays disabled in this 2026-12-04 record;
scoring was enabled on 2026-12-07. The override waives
Q3/Q5/Q8/Q10 rather than performing them. Checks: CHK-115 to CHK-118.

## Not started as of Entry 12 (historical)

At the time of Entry 12 the remaining reasoning engine was not implemented:
query-pattern classification, the runtime evidence-bundle contract and its
citation validation, the LLM explanation of an assigned verdict, and adapter
integration (the traversal and claim feeds that would drive the R-11
detector, the R-12 audit and the R-13 engine with live graph rows and
build counts). The runtime bundle (R-10), citation validation (R-09) and the
LLM explanation have since been implemented; see
[`docs/REASONING-INTEGRATION.md`](../../docs/REASONING-INTEGRATION.md) and
[`REASONING-RULES.md`](./REASONING-RULES.md) §4.
The rules specification is still IN PROGRESS; after the
2026-12-04 Person 1 decisions and the 2026-12-05 U-09 countersignature its
open register items are U-03, U-05, U-06, U-07 and the Person 3
agreements of U-08 (Q4, U-04 and both U-09 behaviors are decided —
REASONING-RULES.md §5.1/§6).

## Entry 13 — fresh Person 1 countersignature for the 2026-12-05 U-09 change

The owner directed the producer (Person 2) on 2026-12-05 to write the
evidence-attachment lifecycle explicitly; Person 2 implemented it in
commit `7584b0f` ("feat(graph): publish evidence lifecycle and unblock
live reasoning"):

- the importer writes the candidate triple
  `unpublished/pending/quarantined` plus `schemaVersion = kg-v1` on every
  `:Evidence` node and `HAS_EVIDENCE` edge, from the shared
  `GRAPH_CANDIDATE_EVIDENCE_RECORD` vocabulary;
- a new `retrieval:graph:publish` stage requires an approved artifact
  whose hash matches the `approvalSha256` recorded on a completed import
  run, then writes `published/approved/promoted` plus the schema version
  on entities, structural relationships, evidence nodes and attachment
  edges, and reports published counts;
- readers and the R-08 validator still gate the attached published
  `GraphEntity`, and `HAS_EVIDENCE` stays outside the nine structural
  `kg-v1` edge types.

Person 1 (adem) countersigned the change on 2026-12-05 after fresh
verification: `packages/api` 228 pass / 1199 assertions (including
publish-graph's "blocks a different approval and an incomplete run" and
"writes the published lifecycle and schema on all four record kinds"),
`packages/modules` 299 pass / 1470 assertions. No application behavior
was changed by the countersignature itself; one stale code comment in
`graph-publication.ts` (it described `reviewState: "approved_candidate"`
and "no publication state at all", contradicting the constant beside it)
was corrected to the implemented triple and disclosed. The countersignature
is recorded in `REASONING-RULES.md` §5/§5.1/§6, README §6/§7,
`VALIDATION-REPORT.md` §7, `docs/REASONING-INTEGRATION.md`,
`docs/reasoning-evaluation.md`, and the scenario manifest's
`decision_record` (superseding U-09 behavior, `amended_at` 2026-12-05,
`person_2_u09_change` and `person_1_u09_change` signature dates). This
countersignature did not itself promote a scenario label, but the manifest
is not `awaiting_manual_review`: it records `status: "manually_reviewed"`,
`scoring: "disabled_by_owner_override"`, and `scenario_approval:
"approved_with_owner_override"` for all 12 scenarios under Person 4's
2026-12-04 owner override. Scoring remains disabled. Checks: CHK-119 to
CHK-121. The record was corrected and re-signed in Entry 14.

## Entry 14 — corrected U-09 countersignature record (2026-12-05)

A read-only audit of the rules work found that Entry 12, Entry 13,
`REASONING-RULES.md` §6 and `VALIDATION-REPORT.md` §6/§7 misstated the
scenario manifest as `awaiting_manual_review` and said no scenario label
was promoted. The manifest actually records `status:
"manually_reviewed"`, `scoring: "disabled_by_owner_override"`, and
`scenario_approval: "approved_with_owner_override"`; all 12 scenarios
(RS-01…RS-12) were approved under Person 4's 2026-12-04 owner override,
recorded in commit `c326ba6` (`manifest.json:5-6`, `:192-236`, `:442`).

No code or behavior changed. The U-09 behavior signature recorded in
Entry 13 remains valid. Person 1 (adem) re-signed the corrected record on
2026-12-05. The correction does not promote a scenario label and does not
enable scoring; `scoring_contract.enabled` remains `false`. The owner
override waives Q3/Q5/Q8/Q10 for label acceptance only; it does not
perform those sign-offs, `person_3_pending` still lists Q3/Q5/Q8, and Q10
remains outstanding in `open_questions` (`manifest.json:455`). The stale
lifecycle, artifact and publisher statements found by the same audit are
tracked separately and are not changed by this entry. Checks: CHK-122.
