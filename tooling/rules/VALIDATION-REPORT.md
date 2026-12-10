# Validation report — independent final audit of Person 1's workstream

- **Superseded (2026-12-09):** items 11, 12 and 14 record the 2026-12-04 state.
  The runtime evidence bundle (R-10), citation validation (R-09), the LLM
  explanation and the API integration suites now exist; see
  `docs/REASONING-INTEGRATION.md` and `REASONING-RULES.md` §4. Scoring was
  enabled on 2026-12-07, so the `scoring: "disabled_by_owner_override"` and
  `scoring_contract.enabled: false` values quoted below are the 2026-12-04
  state, not the current manifest. Everything below remains the audit as
  executed on that date.
- **Date:** 2026-12-04.
- **Method:** every claim below was re-verified against the actual repository
  by direct source reads and by re-executing the relevant suites and gates
  during this audit. Nothing was accepted from the tracking documents
  without evidence. No code was modified during the audit; the only
  corrections made were to documentation (one factual error and five
  markdown files that failed the CI root formatter), both recorded below.
- **Status vocabulary** (README.md §1): IMPLEMENTED (built; checks not yet
  executed), TESTED (checks executed and passed), VERIFIED (independently
  confirmed against the requirement — which is what this audit provides).

## 1. Audit items

| #   | Item                              | Implementation file(s)                                | Status at audit (2026-12-04)        |
| --- | --------------------------------- | ----------------------------------------------------- | ----------------------------------- |
| 1   | Direct reasoning rules            | `reasoning/conclusion.ts`                             | R-01/R-02 VERIFIED; R-03 partial    |
| 2   | Multi-hop reasoning rules         | `reasoning/path-validation.ts`, `conclusion.ts`       | R-05 VERIFIED; R-06 not implemented |
| 3   | Graph path validation             | `reasoning/path-validation.ts`                        | VERIFIED                            |
| 4   | Relationship/direction validation | `reasoning/path-validation.ts`                        | VERIFIED (R-04 partial by design)   |
| 5   | Publication status validation     | `reasoning/publication.ts`, provenance + audit        | VERIFIED                            |
| 6   | Evidence provenance validation    | `reasoning/evidence-provenance.ts`                    | VERIFIED                            |
| 7   | Missing evidence detection        | `reasoning/evidence-audit.ts`                         | VERIFIED                            |
| 8   | Conflicting evidence detection    | `reasoning/evidence-audit.ts`                         | VERIFIED                            |
| 9   | Deterministic conclusions         | `reasoning/conclusion.ts`                             | VERIFIED                            |
| 10  | Deterministic verdicts            | `reasoning/conclusion.ts`                             | VERIFIED                            |
| 11  | LLM claims validation             | none at runtime (offline: `benchmark/…/grounding.ts`) | NOT STARTED                         |
| 12  | LLM citations validation          | none at runtime                                       | NOT STARTED                         |
| 13  | Unit tests                        | 4 test files in `packages/modules/tests/`             | VERIFIED (fresh execution)          |
| 14  | Integration tests                 | none                                                  | NOT STARTED                         |
| 15  | Edge cases                        | across the 4 suites                                   | covered; gaps listed below          |
| 16  | Regression tests                  | across the 4 suites                                   | VERIFIED (fresh execution)          |
| 17  | Documentation accuracy            | `tooling/rules/*`                                     | VERIFIED after one correction       |

Rows 11, 12 and 14 are the audit-time status; R-09/R-10 and the integration
suites were implemented later. The current status is recorded at the start of
§2.11, §2.12 and §2.14 and in `docs/REASONING-INTEGRATION.md`.

## 2. Item findings

### 2.1 Direct reasoning rules (R-01, R-02, R-03)

- **Files/functions:** `conclusion.ts` — `evaluateReasoningConclusion`
  assigns V-01 `supported` (R-01) only when the submitted path passes
  `validateReasoningPath` and every asserted claim is audited complete
  with no conflict and no gate-excluded claim; it assigns V-03
  `not_recorded` (R-02) from the absence detector with RC-01/RC-02 and
  refuses the absence conclusion without the R-02 build identity
  (`absenceBuildIdentity`).
- **Tests:** `retrieval-reasoning-conclusion.test.ts` — the RS-01/RS-02
  supported cases, V-03 with RC-01 and RC-02, the missing-build-identity
  abstention.
- **Fresh result:** 27 pass, 0 fail, 130 assertions (CHK-103, combined
  102 pass / 452 assertions over the four suites).
- **Missing/incomplete:** R-03 (register-fact boundary) is NOT enforced by
  the engine. The claim-scope vocabulary exists and the audit uses it for
  conflict comparability, but nothing rejects a registration-scope source
  backing a clinical claim at conclusion time. This matches the
  documented PARTIALLY IMPLEMENTED status, not an undocumented gap.
- **Unsupported assumptions:** none found. The engine deliberately does
  not associate path endpoints with claims; the tracking docs state why
  (no approved rule defines the check; R-10 would anchor it).

### 2.2 Multi-hop reasoning rules (R-05, R-06)

- **Files/functions:** `path-validation.ts` — `REASONING_MAX_DEPTH = 4`
  (it was 2 when this audit was written; raised for the four-hop chain work),
  `REASONING_DEPTH_POLICY`, the depth clause after the allowlist;
  `conclusion.ts` propagates V-11.
- **Tests:** two-hop supported conclusion; the allowlist-conforming
  three-step path returning V-11 `unsupported_depth`.
- **Missing/incomplete:** R-06 (generation-side query budget) is NOT
  implemented and its numbers are UNDEFINED (U-06), exactly as documented.

### 2.3 Graph path validation (R-07)

- **Files/functions:** `validateReasoningPath` — fixed clause order
  (publication, relationship, steps, allowlist, depth, identity), reuses
  `validateGraphBatch`, deduplicates records for structural validation,
  preserves the original path.
- **Tests:** 21 in `retrieval-reasoning-path-validation.test.ts`, all
  fresh-passing (CHK-103).
- **Result:** VERIFIED.

### 2.4 Relationship and direction validation (R-04)

- **Files/functions:** `REASONING_REVERSE_EDGE_TYPES` (composition,
  classification, membership) and `REASONING_PROVENANCE_ONLY_EDGE_TYPES`
  in `path-validation.ts`; reverse traversal of any other type and
  non-terminal provenance connectors return V-09 with RC-04.
- **Tests:** approved reverse paths accepted; disallowed reverse,
  provenance connector and V-09/RC-04 propagation rejected.
- **Missing/incomplete:** the query-pattern classification layer is not
  implemented, so V-10 `no_meaningful_path` is never assigned. Documented
  as R-04 PARTIAL; confirmed.

### 2.5 Publication status validation (G-01)

- **Files/functions:** `publication.ts` — `checkReasoningPublication`
  classifies a lifecycle triple as published / excluded / unverifiable
  against the kg-v1 vocabulary, so missing or unrecognized lifecycle
  fields are never treated as an explicit exclusion; used by
  `evidence-provenance.ts` and `evidence-audit.ts`. `path-validation.ts`
  reuses `isPublishedGraphRecord` for the exact published triple.
- **Tests:** provenance publication cases; the audit suite's
  unverifiable-vs-excluded and mixed-candidate cases; the conclusion
  suite's V-08 propagations (absence, path edge, all-excluded basis).
- **Result:** VERIFIED.

### 2.6 Evidence provenance validation (R-08)

- **Files/functions:** `evidence-provenance.ts` —
  `validateReasoningEvidence`, `REASONING_EVIDENCE_KINDS` (exactly
  `registry_fact`, `text_span`); build identity, `REGISTERED_IN → Source`
  chain, canonical `productKey`; text-span artifact, quote, offsets and
  `sha256(quote)` hash; writer-set `id`/`buildId`/`updatedAt` stripped
  only for the structural pass.
- **Tests:** 22 in `retrieval-reasoning-evidence-provenance.test.ts`
  (CHK-103 fresh pass), including the applied-rows regression.
- **Missing/incomplete:** live text-span validation needs an adapter that
  selects the full fields; the reader still returns only `evidenceId`,
  `artifactId`, `quote`, `entityId` (verified at
  `packages/api/src/adapters/retrieval/graph-evidence.ts:38-43`).

### 2.7 Missing evidence detection (R-11)

- **Files/functions:** `evidence-audit.ts` —
  `detectMissingReasoningEvidence`: RC-01/RC-02 from the supplied build
  edge counts; a missing count is reported (`missing_build_edge_count`),
  never read as zero; V-08 with RC-03 and counts only; missing or
  unrecognized lifecycles are unverifiable with no verdict; a missing
  entity gets no verdict.
- **Tests:** thirteen relevant cases in the audit suite, fresh-passing.
- **Unsupported assumptions:** none. Absence is never stated as a
  negative fact (asserted in the messages and tests).

### 2.8 Conflicting evidence detection (R-12)

- **Files/functions:** `evidence-audit.ts` —
  `auditReasoningEvidenceClaims`: claims comparable on medicine, section,
  claim scope and field with raw exact value inequality; V-07 with every
  claim's source, authority level, row reference, observation state and
  evidence ids; `winner` and `resolution` null; disagreements with
  incomplete provenance kept as conflict reviews with `verdict: null`.
- **Tests:** seven relevant cases in the audit suite (RS-05 shape,
  same-source disagreement, agreeing values, incomparable dimensions,
  unpublished exclusion, two blocked reviews), fresh-passing.
- **Missing/incomplete:** value comparison is raw string inequality only
  (no folding, tolerance or units) — a conservative floor, documented.

### 2.9 Deterministic conclusions (R-13 first half)

- **Files/functions:** `evaluateReasoningConclusion` — all three
  validations run before any verdict is assigned (the trace is always
  complete); a fixed documented precedence decides; the conclusion
  returns the applied rule, reason code, verdict id, all validation
  results and the unchanged input.
- **Tests:** trace-preservation and every-branch cases; fresh pass.

### 2.10 Deterministic verdicts (R-13)

- **Files/functions:** `REASONING_VERDICTS` / `REASONING_VERDICT_IDS`
  quote the twelve adopted labels (locked by test); only the six
  derivable labels are emitted; abstention is `verdict: null` with the
  blocking reasons (U-04). No model, clock or random source is involved.
- **Tests:** the required repeated-run determinism test — five runs over
  the same supported input plus a rebuilt deep-equal input serialize
  byte-identically; the conflict and abstention branches repeat
  identically. Fresh pass (CHK-103).
- **Result:** VERIFIED. The LLM cannot override a verdict because no LLM
  participates; prose explanation is out of scope pending R-09/R-10.

### 2.11 LLM claims validation (R-09) ? NOT STARTED at audit (2026-12-04)

**Current status (2026-12-09):** implemented. The runtime output validator is
`packages/modules/src/retrieval/reasoning/output.ts`; the reasoning service
`packages/api/src/reasoning/service.ts` validates the model output against the
evidence bundle and falls back deterministically on any failure. See
`docs/REASONING-INTEGRATION.md`.

- **Actual state:** no runtime validator exists anywhere in
  `packages/`. The deterministic mechanics exist only in the offline
  benchmark: `packages/benchmark/src/evaluation/grounding.ts`
  (`parseCitations` over the `[E#]` grammar defined beside the oracle
  prompt at `prompts/oracle/v1.ts:9`; `computeGroundingSignals` flags
  out-of-bundle citations, uncited answered responses, and numbers absent
  from every supplied passage). Its tests pass (freshly executed within
  the 218-pass benchmark suite, CHK-100).
- **Audit action:** an implementation request for this rule was issued
  earlier in the session and inspection began (citation grammar, response
  behavior detection, the RS-12 contract); no code was written before the
  audit interrupted it, and the audit itself did not implement it
  (no approval to modify code). No claim schema was invented.

### 2.12 LLM citations validation (R-10) ? NOT STARTED at audit (2026-12-04)

**Current status (2026-12-09):** implemented. `output.ts` validates model
citations against the evidence bundle, and the conversational corpus path
validates citation membership in `packages/contracts/src/retrieval-citation.ts`
with the harness `citation-guard` hook. V-12 remains a fallback reason rather
than a conclusion verdict.

- **Actual state:** no runtime bundle/citation contract exists; V-12
  `invalid_citation` is locked out of the conclusion engine by the
  vocabulary test. The future implementation must reuse the existing
  marker grammar and the RS-12 contract (reject with `invalid_citation`,
  list the invalid ids, never silently drop the citation), which this
  audit confirmed as the only existing citation implementation.

### 2.13 Unit tests — VERIFIED

- Four files: path-validation (21), evidence-provenance (22),
  evidence-audit (32), conclusion (27). Fresh execution during this
  audit: **102 pass, 0 fail, 452 assertions, 4 files** (CHK-103). Full
  `@repo/modules` suite: **235 pass, 0 fail, 1247 assertions, 16 files**
  (CHK-104).

### 2.14 Integration tests ? NOT STARTED at audit (2026-12-04)

**Current status (2026-12-09):** implemented as API integration suites and a
live Neo4j probe; see `docs/REASONING-INTEGRATION.md` and
`packages/api/tests/retrieval-graph-reasoning.test.ts`.

- No adapter, API route, or live-graph integration exists; nothing feeds
  the validators from Neo4j or the retrieval reader. Documented as
  remaining work; confirmed accurate. The benchmark's live Groq smoke
  remains skipped by design.

### 2.15 Edge cases

Covered by the suites: empty conclusion input; unknown/incomplete
absence requests; missing requested entity; missing, invalid and absent
build counts; unverifiable vs excluded lifecycles and mixed candidates;
no-leak assertions over the derived surface; agreeing values;
incomparable fields/sections/scopes; same-source disagreement; blocked
conflicts; all-excluded vs mixed bases; structural path defects
(label-mismatch, unknown edge type, non-canonical ids, self-loop via the
shared structural validator); depth 3; reverse disallowed; writer-set
`buildId`/`updatedAt` rows; unsupported provenance kind; quote-hash
mismatch; invalid offsets; missing attachment; missing claim/source/
authority/row ids; invalid claim scope; a recorded edge without claims.

Gaps, all documented rather than hidden: duplicate `evidenceId`
uniqueness is unchecked (it belongs to the unimplemented R-10 bundle
contract); path-to-claim association is unchecked (no approved rule);
conflict values compare raw strings only; V-02/V-04/V-05/V-06/V-10/V-12
have no derivation path (U-01, U-02, R-14, R-09/R-10).

### 2.16 Regression tests — VERIFIED

- The provenance suite's applied-rows test guards the build's writer
  metadata rewrite; the vocabulary locks (12 verdicts/ids, 2 evidence
  kinds, 4 reason codes, 5 statuses) freeze the adopted vocabularies; the
  no-leak assertions guard R-11; the repeated-run byte-reproducibility
  tests guard determinism. All suites were re-executed fresh during this
  audit after the claim-scope relocation, with zero regressions.

### 2.17 Documentation and tracking accuracy — VERIFIED after one correction

- **Error found and corrected:** IMPLEMENTATION-LOG Entry 10 claimed the
  conclusion suite passes "27/27 with **161** assertions"; the actual
  count is **130** (161 is the audit suite's count). Corrected during
  this audit (CHK-107).
- **Defect found and fixed:** the CI static-analysis stage runs
  `bunx --no-install oxfmt --check .` at the repository root, which
  covers this workspace's markdown; five workspace documents failed it.
  They were formatted with `oxfmt --write tooling/rules` and now pass
  (CHK-110). No code was touched.
- **Sampled citations verified exact:** `authority.ts:91-98`
  (AUTHORITY_PRECEDENCE at 91), `authority.ts:227-337`
  (findAuthorityOverlaps at 227), `retrieval-claim-scope.ts:38-41`
  (claimScopeForSource at 39), `manifest.json:58-59` (the build identity
  used by every fixture), `graph-evidence.ts:38-43` (the reader's four
  returned fields), `graph-import.ts:463-494` (HAS_EVIDENCE merges; no
  `publicationState` anywhere in the file — the U-09 claim),
  `graph-schema.ts:155-162` (GraphEdge carries no `id`).
- All CHK-recorded counts match the fresh re-executions; the
  development-time failures (CHK-071/072, CHK-089) are disclosed rather
  than hidden.

## 3. CI-stage evidence (executed locally during this audit)

| CI stage        | Local result                                                                                                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Supply chain    | `bun install --frozen-lockfile` clean; `audit:lock` passed (604800s release age); `audit:dependencies` **FAILED** — pre-existing unreviewed HIGH `dompurify:GHSA-hrxw-jjj6-2g2j` in the committed graph, untouched by this workstream; `security:fix --dry-run` errored ("invalid package name"). Owner decision required (CHK-111). |
| Retrieval gate  | **Passed** — "retrieval gate passed {questions:50}" on the current tree (CHK-112).                                                                                                                                                                                                                                                   |
| Generated state | `ghostinit sync --check` — **in sync** (CHK-108).                                                                                                                                                                                                                                                                                    |
| Static analysis | `lint:all` **passes end to end** (frontend ownership 1344 files, server-only boundary); `ghostinit check --json` **zero findings**; root `oxfmt --check .` **passes for this workspace after CHK-110**; workspace `format:check` 24/25 — the only failure is the owner's four un-ignored benchmark artifacts (CHK-109).              |
| Tests           | Root `bun run test` — **11/11 workspaces, 0 fail** (1 skipped live Groq smoke) (CHK-108).                                                                                                                                                                                                                                            |
| Build           | **Passed this session** (CHK-101) on identical code; the only changes since are markdown documents. The build's `next-env.d.ts` rewrite was restored.                                                                                                                                                                                |
| Database        | `db:verify` **passed** against the running pinned image: PostgreSQL 18.7, vector 0.8.7, halfvec available, finite distances (CHK-113). Image rebuild skipped — the exact pinned image is running healthy and its inputs are untouched.                                                                                               |
| Containers      | **Not run locally**: the stage deletes `node_modules` across the repository and mutates `package.json`'s prepare hook — destructive on a development machine. Its inputs are untouched by this workstream.                                                                                                                           |

Remote CI observation was initially blocked (no `gh` CLI; the first
API attempt failed), so the stages above were executed locally first.
The GitHub API then became reachable, and the pushed commit's CI run
was babysat to completion:

**Remote CI run #119 (commit `8ad6710`):**

| Stage           | Conclusion                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| Supply chain    | **failure** — the pre-existing `dompurify:GHSA-hrxw-jjj6-2g2j` advisory (CHK-111); not caused by this workstream |
| Retrieval gate  | success                                                                                                          |
| Generated state | success                                                                                                          |
| Static analysis | success                                                                                                          |
| Tests           | success                                                                                                          |
| Build           | success                                                                                                          |
| Database        | success                                                                                                          |
| Containers      | success                                                                                                          |

Seven of eight jobs are green; every stage that touches this workstream
passes remotely. The single red stage is the dependency advisory, which
the repository's own policy leaves to the project owner
(`bun run security:fix`, after reviewing why `security:fix --dry-run`
currently errors).

## 4. Findings that predate or sit outside this workstream

- The supply-chain failure (`dompurify:GHSA-hrxw-jjj6-2g2j`) exists in the
  committed dependency graph. This workstream changed no dependency and
  no lockfile. Per the repository's dependency-security policy the audit
  fails closed until the owner resolves it; it was not bypassed.
- The project owner's concurrent benchmark work (staged `.gitignore`
  edit, a new `runs/retrieval-metrics.json`, modified baseline and trace)
  remains staged and untouched. Root formatting fails only on those four
  user-owned artifacts; they are excluded from this workstream's commit.

## 5. Final classification (2026-12-04)

**Current status (2026-12-09):** R-09/R-10, the runtime evidence bundle, the
LLM explanation and the adapter/integration suites are implemented. R-06 was
fixed on 2026-12-09 (see `REASONING-RULES.md` and CHK-139); R-03 and V-10 remain
partial/unimplemented. The classifications below are the audit state.

- **IMPLEMENTED and TESTED and VERIFIED:** items 1-10 (R-01, R-02, R-04
  partial, R-05, R-07, R-08, G-01 publication classification, R-11,
  R-12, R-13 conclusions and verdicts).
- **IMPLEMENTED, TESTED, VERIFIED as partial (documented):** R-03
  (boundary not enforced), R-04 (query patterns missing), which is why
  V-10 is never assigned.
- **NOT STARTED:** items 11-12 (R-09/R-10 runtime citation and claim
  validation), item 14 (integration tests), R-06, R-14, the evidence
  bundle contract, the LLM explanation step, adapter integration.
- **Failed gates at audit time:** `audit:dependencies` (pre-existing,
  owner decision) and root formatting on the owner's four benchmark
  artifacts. No failing test belongs to this workstream.
- **Blocked:** the UNDEFINED register U-01…U-09; joint sign-offs; live
  `kg-v1` verification; scenario promotion (superseded by the 2026-12-04
  owner override; see §8).

## 6. Addendum — 2026-12-04 (Q4, U-04, U-09 decisions)

After the audit commits and the separate supply-chain repair (`0c26034`),
the project owner (Person 1) countersigned Q4 and U-09 and decided U-04:
general insufficiency is not a verdict — no insufficiency label is adopted,
and abstention keeps `verdict: null` with the blocking reasons retained.
The implemented behaviour was re-verified against fresh test runs before
the decisions were recorded (CHK-115 to CHK-117): the graph entity
resolver never substring-matches and returns every exact candidate with
match basis and truncation; the conclusion engine abstains with
`verdict: null` on insufficient evidence; the evidence validator gates the
attached published `GraphEntity` and never fabricates attachment
lifecycle. The register's remaining open items are U-03, U-05, U-06, U-07
and the Person 3 agreements of U-08. These contract decisions did not
promote a scenario label, but the manifest is not `awaiting_manual_review`:
it records `status: "manually_reviewed"`, `scoring:
"disabled_by_owner_override"`, and `scenario_approval:
"approved_with_owner_override"` for all 12 scenarios under Person 4's
2026-12-04 owner override. Scoring remains disabled; the override waives
Q3/Q5/Q8/Q10 rather than performing those sign-offs.

## 7. Addendum — 2026-12-05 (fresh U-09 countersignature)

On 2026-12-05 the owner directed the producer to write the attachment
lifecycle explicitly. Person 2 implemented it in commit `7584b0f`: the
importer writes `unpublished/pending/quarantined` plus
`schemaVersion = kg-v1` on every `:Evidence` node and `HAS_EVIDENCE` edge,
and a new approval-gated `retrieval:graph:publish` stage refuses a
missing run, a non-completed run, an unapproved artifact and an approval
hash that does not match the one recorded on the import run before it
writes `published/approved/promoted`. Readers and the R-08 validator
still gate the attached published `GraphEntity`; `HAS_EVIDENCE` remains
outside the nine structural `kg-v1` edge types.

Person 1 (adem) countersigned that change on 2026-12-05 after
re-verifying the implemented behaviour against fresh runs (CHK-119 to
CHK-121): `packages/api` 228 pass / 1199 assertions, `packages/modules`
299 pass / 1470 assertions. One stale code comment that contradicted the
constant beside it (`graph-publication.ts` described
`reviewState: "approved_candidate"` and "no publication state at all")
was corrected to the implemented `unpublished/pending/quarantined`
triple; no behavior changed. The earlier 2026-12-04 U-09 countersignature
applied to the superseded no-lifecycle behavior and is kept as history.
This countersignature did not itself promote a scenario label, but the
manifest is not `awaiting_manual_review`: it records
`status: "manually_reviewed"`, `scoring: "disabled_by_owner_override"`,
and `scenario_approval: "approved_with_owner_override"` for all 12
scenarios under Person 4's 2026-12-04 owner override. Scoring remains
disabled, and its `decision_record` carries the superseding U-09 behavior
with the fresh signature dates. The earlier wording is corrected and
re-signed in §8.

## 8. Addendum — 2026-12-05 (corrected U-09 countersignature record)

A read-only audit of the 2026-12-05 countersignature found that §6 and §7
misstated the scenario manifest: they said no scenario label was promoted
and the manifest stays `awaiting_manual_review`. The manifest actually
records `status: "manually_reviewed"`, `scoring:
"disabled_by_owner_override"`, and `scenario_approval:
"approved_with_owner_override"`; all 12 scenarios (RS-01…RS-12) were
approved under Person 4's 2026-12-04 owner override, recorded in commit
`c326ba6` (`manifest.json:5-6`, `:192-236`, `:442`). The U-09 behavior
countersignature itself is unchanged: the importer, publisher, reader
gates and tests described in §7 remain as recorded.

Person 1 (adem) re-signed the corrected record on 2026-12-05. The
correction does not promote any scenario label and does not enable
scoring; `scoring_contract.enabled` remains `false`. The owner override
waives Q3/Q5/Q8/Q10 for label acceptance only; it does not perform those
sign-offs, `person_3_pending` still lists Q3/Q5/Q8, and Q10 remains
outstanding in `open_questions` (`manifest.json:455`).
