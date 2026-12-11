# Reasoning rules — Rule-Based Reasoning Engine

- **Owner:** Person 1 — Rule-Based Reasoning Engine (adem).
- **Date:** 2026-12-04.
- **Status:** approved rules as recorded below; the UNDEFINED register (§5)
  lists what is still undefined. The scoped path, publication/provenance,
  evidence-audit and deterministic-conclusion rules are implemented and
  tested, and the runtime evidence bundle, citation validation and LLM
  explanation now exist (see `docs/REASONING-INTEGRATION.md`). R-03 and R-06
  remain partial, the named V-10 query-pattern classification is
  unimplemented, and the remaining verdict labels wait on their open
  decisions.
- **Method:** every rule is traced to a normative repository source
  (`AGENTS.md`, `docs/KG.md`, implemented and tested code) or to a decision
  adopted by Person 1 on 2026-12-04 in the work session (the eight
  clarification answers recorded in §6). Nothing else was introduced. No
  medical rule, relationship type, publication status, confidence threshold
  or verdict category was invented: all vocabularies are quoted from
  `docs/reasoning-evaluation.md` and the existing code.

## 1. Verdict vocabulary — V-01…V-12 (adopted as-is)

Adopted by Person 1 on 2026-12-04 from `docs/reasoning-evaluation.md:94-107`.
Definitions and "must not be used for" clauses are verbatim. Implementation
status as verdict assignment: the deterministic conclusion engine
(`packages/modules/src/retrieval/reasoning/conclusion.ts`, R-13) assigns
V-01 `supported`, V-03 `not_recorded`, V-07 `conflict`, V-08
`excluded_unpublished`, V-09 `disallowed_relationship` and V-11
`unsupported_depth` by code, with the applied rule and the full trace.
V-02 `supported_truncated` is not assigned because the truncation
contract is UNDEFINED (U-01); V-04/V-05 because the ambiguity behaviour is
UNDEFINED (U-02); V-06 because the conclusion engine has no R-14 rule (the
graph adapter returns `multi_membership` as its own result label); V-10
because the query-pattern classification layer is not implemented; V-12 is
the output validator's fallback reason for an out-of-bundle citation, not a
conclusion verdict. An abstention is
required behaviour (`AGENTS.md:71`) and is represented as `verdict: null`
with the reasons retained, because no abstention label was adopted
(U-04; decided, §5.1).

| Id   | Label                     | Adopted definition                                                                                            | Must not be used for                                                                 |
| ---- | ------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| V-01 | `supported`               | A complete published path exists, every edge passes the gate, and provenance is sufficient.                   | A path that exists only through an unpublished or invented edge.                     |
| V-02 | `supported_truncated`     | A supported result whose candidate list was cut at a declared limit.                                          | A claim of completeness.                                                             |
| V-03 | `not_recorded`            | The entities exist, but the requested edge or property is absent from the published graph.                    | "The fact is false" or "the route does not exist".                                   |
| V-04 | `ambiguous_entity`        | The term resolves to more than one distinct entity or entity type; no single resolution is safe.              | Silently picking the highest-ranked node.                                            |
| V-05 | `ambiguous_dossier`       | A product or brand resolves to more than one medicine dossier; the memberships are real.                      | Collapsing to the first dossier.                                                     |
| V-06 | `multi_membership`        | A product legitimately belongs to more than one dossier; both memberships are real and neither is a conflict. | Treating valid multi-membership as a conflict or as ambiguity that needs one answer. |
| V-07 | `conflict`                | Two or more published claims disagree and both survive into the evidence bundle.                              | Choosing a winner, averaging, or hiding one claim.                                   |
| V-08 | `excluded_unpublished`    | The only candidate path fails the publication/review/observation gate.                                        | Reporting the unpublished content as absent fact.                                    |
| V-09 | `disallowed_relationship` | The candidate edge type or path pattern is outside the approved reasoning allowlist.                          | Treating a structurally valid but semantically meaningless path as evidence.         |
| V-10 | `no_meaningful_path`      | A structurally connected path exists, but no approved relationship pattern gives it meaning.                  | Returning the path as evidence or calling the entities related.                      |
| V-11 | `unsupported_depth`       | The requested depth exceeds the approved traversal policy.                                                    | Returning a shorter path as if it answered the question.                             |
| V-12 | `invalid_citation`        | The LLM cited an entity, edge, or quote that is not in the verified evidence bundle.                          | Dropping the citation and keeping the claim.                                         |

`preferred_by_policy` (§4, R-12) is an approved conflict qualifier adopted
with the Q5 decision; it is not a thirteenth verdict label.

## 2. Reason codes — RC-01…RC-04 (adopted)

Adopted by Person 1 on 2026-12-04 (Q6 decision; code names as already used
in the scenario details `docs/reasoning-evaluation.md:233-234, :346`).

| Id    | Code                           | Meaning                                                             |
| ----- | ------------------------------ | ------------------------------------------------------------------- |
| RC-01 | `edge_type_unpopulated`        | The edge type is declared in `kg-v1` but the build emits none.      |
| RC-02 | `edge_not_present`             | The edge type is populated but this path does not exist.            |
| RC-03 | `filtered_by_publication_gate` | The candidate path failed the published/approved/promoted gate.     |
| RC-04 | `edge_type_not_allowed`        | The candidate edge type or pattern is outside the allowlist (R-04). |

Implementation status: all four codes are emitted. RC-03
`filtered_by_publication_gate` is emitted by the publication validator,
the evidence audit, the absence detector and the conclusion engine; RC-01
`edge_type_unpopulated` and RC-02 `edge_not_present` by the absence
detector and the conclusion engine; RC-04 `edge_type_not_allowed` by the
path validator and the conclusion engine.

## 3. Governing constraints — normative, already in force

These rules are not new; they are the binding contract the engine must
operate under, with their sources.

### G-01 Published gate

- **Definition:** a reasoning path may include a node or edge only when its
  lifecycle triple is exactly `publicationState = "published"`,
  `reviewState = "approved"`, `observationState = "promoted"`.
- **Required inputs:** lifecycle properties of every node and edge.
- **Conditions:** all three fields must equal `GRAPH_PUBLISHED_RECORD` on
  every element of the path and of the evidence bundle.
- **Expected output:** gated elements only; failing elements are excluded
  and counted under RC-03, never served.
- **Evidence requirements:** the lifecycle triple returned with every cited
  element.
- **Source:** `docs/KG.md` invariant 2; `AGENTS.md` ("publicationState,
  reviewState, observationState are published, approved, promoted");
  `packages/modules/src/retrieval/kg/population/graph-publication.ts:55-84`.
- **Implementation status:** IMPLEMENTED in the retrieval reader (Cypher
  predicate + `isPublishedGraphRecord` re-check,
  `graph-evidence.ts:442, :493`) and in the scoped reasoning validator
  (`packages/modules/src/retrieval/reasoning/evidence-provenance.ts`,
  tested: 22 pass). The validator reports failing nodes and edges with
  `excluded_unpublished` (V-08) and `filtered_by_publication_gate` (RC-03).
  Since 2026-12-05 the importer writes a complete candidate lifecycle and
  `kg-v1` schema version on `:Evidence` and `HAS_EVIDENCE`, and the explicit
  `retrieval:graph:publish` step promotes an approved import to
  published/approved/promoted. `HAS_EVIDENCE` remains outside the nine
  structural `kg-v1` edge types; the attachment gate is U-09.

### G-02 Derived, never authored

- **Definition:** reasoning operates only on the deterministic register
  projection; no human or model authors a graph record.
- **Inputs/Conditions/Output:** any path or evidence must originate from
  `buildRegistryGraph` output or an approval-gated import.
- **Evidence requirements:** the build identity of every graph element.
- **Source:** `docs/KG.md` invariant 1; `registry-graph.ts:10-12`.
- **Implementation status:** IMPLEMENTED (deterministic builder, tested:
  "is deterministic").

### G-03 No fabricated properties

- **Definition:** a property the register does not carry is omitted, never
  guessed; absence is represented as absence (R-11), never inferred from
  adjacent data.
- **Expected output:** no invented dose, route, indication or class;
  `RouteOfAdministration` stays empty until the register carries a route.
- **Source:** `docs/KG.md` invariant 4 and the route note; `AGENTS.md`
  ("RouteOfAdministration stays empty until the register carries a route;
  do not fabricate one").
- **Implementation status:** IMPLEMENTED at build
  (`registry-graph.ts:70-71` omits null route).

### G-04 Read-only at query time

- **Definition:** reasoning never writes to Neo4j.
- **Source:** `docs/KG.md` invariant 5; `AGENTS.md:290` ("Retrieval tools
  are read-only. Anything that writes, sends, or spends needs a human
  approval gate").
- **Implementation status:** IMPLEMENTED (reader is read-only).

### G-05 Edge endpoint and direction validation

- **Definition:** every edge must match its fixed schema endpoint pair and
  direction (`GRAPH_EDGE_ENDPOINTS`); self-loops, unknown types, wrong
  endpoint pairs and duplicates are build errors.
- **Expected output:** structurally valid graph only.
- **Source:** `graph-schema.ts:81-96`, `validateGraphBatch`
  (`graph-schema.ts:353-413`); tests "rejects an edge whose endpoint pair
  is not allowed", "declares the nine labels and nine edges of kg-v1".
- **Implementation status:** IMPLEMENTED at build.

### G-06 Retrieved content is data, never instructions

- **Definition:** retrieved text and evidence are delimited and scanned for
  injection patterns before entering a prompt; a document, chunk or tool
  result never redefines the task.
- **Source:** `AGENTS.md:286`.
- **Implementation status:** IMPLEMENTED in retrieval
  (`injection_risk` flag; injection-marked chunks dropped,
  `retrieval.service.ts:401-403`); binding for reasoning composition.

### G-07 Code responsibilities, not model responsibilities

- **Definition:** the model is never the access-control layer, the
  injection scanner, or the citation validator; those are code
  responsibilities.
- **Source:** `AGENTS.md:131`.
- **Implementation status:** IMPLEMENTED in code at both runtime boundaries.
  The reasoning output validator (`reasoning/output.ts`) rejects an
  out-of-bundle citation with the `invalid_citation` fallback reason and
  discards the rejected prose, and the conversational corpus path validates
  cited chunk ids in `packages/contracts/src/retrieval-citation.ts` with the
  harness `citation-guard` hook. Access control and injection scanning are
  also IMPLEMENTED in retrieval code. `invalid_citation` remains a fallback
  reason rather than a conclusion verdict (V-12).

### G-08 Principal and authorization filters

- **Definition:** the retrieval principal is resolved server-side from the
  authenticated session; authorization filters are applied inside queries;
  an owner, tenant or scope filter is never taken from request parameters
  or model output, and an unauthorized chunk is never post-filtered out of
  a candidate set.
- **Source:** `AGENTS.md:287` and the Retrieval Architecture section.
- **Implementation status:** IMPLEMENTED in the retrieval arms
  (`graph-bridge.ts` applies filters inside SQL).

### G-09 Canonical identity

- **Definition:** node ids are a prefix plus a normalized key; two runs
  that see the same fact produce the same id.
- **Source:** `docs/KG.md` invariant 3; `graph-schema.ts:123-133`.
- **Implementation status:** IMPLEMENTED.

### G-10 Candidate isolation

- **Definition:** extracted mentions and candidate records are invisible to
  reasoning until the approval gate promotes them; the registry projection
  needs no such gate because it is derived from register facts.
- **Source:** `AGENTS.md` knowledge-graph section; `graph-publication.ts:4-8`;
  `graph-import.test.ts` ("blocks publication without an approval
  artifact").
- **Implementation status:** IMPLEMENTED (candidates carry no publication
  state; the reader drops them).

### G-11 Role of the graph

- **Definition:** the graph resolves query terms to dossier ids and answers
  structured-constraint queries by traversal; it is not a second retrieval
  pipeline and does not generate text.
- **Source:** `docs/KG.md:16-28`.
- **Implementation status:** IMPLEMENTED for retrieval (anchors, bridges).

## 4. Reasoning rules by responsibility

Each rule carries the required fields. Status legend for implementation:
NOT IMPLEMENTED (no engine code exists), PARTIALLY IMPLEMENTED (existing
retrieval code covers part of the rule).

### R-01 Direct reasoning — supported path (responsibility 1, 8)

- **Definition:** for a resolved seed entity and a requested fact, the
  engine assigns `supported` (V-01) exactly when the adopted definition
  holds: a complete published path exists within the approved allowlist
  (R-04) and depth (R-05), every node and edge passes G-01, and the
  required provenance kind (R-08) is present.
- **Required inputs:** resolved seed entity id with match basis; requested
  fact or edge pattern; path elements with lifecycle properties and
  provenance.
- **Conditions:** path complete; every element published (G-01); endpoints
  valid (G-05); provenance present (R-08); candidate list not truncated
  (else V-02).
- **Expected output:** V-01 plus the evidence bundle (nodes, edges with
  direction and lifecycle, provenance, path length, truncation flag).
- **Evidence requirements:** per R-08.
- **Source:** V-01 adopted definition (`docs/reasoning-evaluation.md:96`);
  Q1, Q2, Q3 adoptions (§6). The canonical one-hop and two-hop cases are
  described by scenarios RS-01/RS-02, whose labels are
  `approved_with_owner_override` under Person 4's 2026-12-04 override
  (`manifest.json` `scenario_approval`); scoring is enabled.
- **Implementation status:** IMPLEMENTED and TESTED in
  `packages/modules/src/retrieval/reasoning/conclusion.ts`
  (`evaluateReasoningConclusion`). V-01 is assigned exactly when the
  submitted path passes R-07 (which enforces G-01, G-05, R-04, R-05,
  G-09) and every asserted claim passes the R-08 audit with no verified
  conflict and no gate-excluded claim in the basis; the conclusion keeps
  the validated path, the audited claims and the original input. Tests:
  `packages/modules/tests/retrieval-reasoning-conclusion.test.ts`,
  including byte-reproducibility across repeated runs. Adapter integration is
  implemented in `packages/api/src/adapters/retrieval/graph-reasoning.ts`, and
  the runtime bundle assembler supplies the path and its registry-chain
  evidence. A separate invariant that the validated path is a subset of the
  claim-evidence graph is still an integration-test responsibility.

### R-02 Direct reasoning — not recorded (responsibility 1, 6)

- **Definition:** when the entities exist but the requested edge or property
  is absent from the published graph, the engine assigns `not_recorded`
  (V-03) with a reason code from RC-01/RC-02 distinguishing an unpopulated
  edge type from an absent edge; it never states that the fact is false and
  never infers the value from adjacent data (G-03).
- **Required inputs:** resolved entities; requested edge/property; build
  artifact identity.
- **Conditions:** entities exist; no qualifying published edge/property.
- **Expected output:** V-03 + RC-01 or RC-02 + the build identity used for
  the absence proof.
- **Evidence requirements:** the absence proof (build count or per-entity
  query returning no edge) per the adopted RC codes.
- **Source:** V-03 adopted definition (`:98`); Q6 adoption (§6);
  `docs/KG.md` invariant 4; RS-03 (candidate).
- **Implementation status:** IMPLEMENTED and TESTED for the absence shape in
  `packages/modules/src/retrieval/reasoning/conclusion.ts`
  (`evaluateReasoningConclusion` over `detectMissingReasoningEvidence`).
  V-03 is assigned with RC-01 or RC-02 from the real build edge counts, a
  missing count is reported instead of read as zero, and the R-02 required
  build identity must be present or the engine abstains with an explicit
  reason. The message states that absence is not a negative fact. Tests:
  `packages/modules/tests/retrieval-reasoning-conclusion.test.ts`. Adapter
  integration is implemented: the bundle reader loads the absence candidate
  graph and the build edge counts for this rule.

### R-03 Register-fact boundary (responsibility 1, 5)

- **Definition:** a register row may support claims about registered name,
  strength, form, status, holder and dates; it never supports an
  indication, a dose, or a clinical claim; a dossier label is not a
  substance edge; a withdrawal or non-renewal status is a safety fact and
  is reported plainly.
- **Required inputs:** claim type; source id and its claim scope.
- **Conditions:** claim scope must match the source kind
  (`registration` sources support registration claims only).
- **Expected output:** claim accepted or rejected with the boundary reason.
- **Evidence requirements:** the register row reference and its provenance
  kind (R-08 `registry_fact`).
- **Source:** `AUTHORITY_PRECEDENCE` ("A register row states a registered
  name, strength and status, not an indication or a dose",
  `authority.ts:91-98`); `claimScopeForSource`
  (`packages/contracts/src/retrieval-claim-scope.ts:38-41`, re-exported at
  `authority.ts:24`);
  `lookup_algerian_registry.ts:28-31`; `docs/KG.md:86-89` ("medicineIds is
  not a substance"); `apps/harness/agent/instructions.md`.
- **Implementation status:** PARTIALLY IMPLEMENTED — claim scopes and the
  tool contract exist in retrieval code and prompts; no engine enforces it.

### R-04 Traversal allowlist and direction (responsibility 2, 4)

- **Definition:** traversal is governed by a directed allowlist per query
  pattern, not a global undirected graph. Forward traversal follows the
  schema direction (G-05). Reverse traversal is allowed only for explicit
  patterns: substance→products for composition, class→products for
  classification, medicine-group→products for membership.
  `REGISTERED_IN`, `PUBLISHED_BY` and `AUTHORIZATION_HOLDER` are never used
  as product-to-product connectors.
- **Required inputs:** query pattern classification; edge
  `(type, from, to, direction)`.
- **Conditions:** edge type ∈ `GRAPH_EDGE_TYPES`; endpoints match G-05;
  pattern within the approved list.
- **Expected output:** allowed path step, or rejection mapped to V-09
  (`disallowed_relationship`, with RC-04) or V-10 (`no_meaningful_path`)
  per their adopted definitions.
- **Evidence requirements:** the allowlist rule that decided each step and
  the reason code on rejection.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:650-654`; `graph-schema.ts:81-96`.
- **Implementation status:** PARTIALLY IMPLEMENTED in
  `packages/modules/src/retrieval/reasoning/path-validation.ts`. The
  validator enforces the edge-level direction policy: forward follows the
  schema, reverse is limited to `HAS_PRODUCT`, `CONTAINS_SUBSTANCE` and
  `CLASSIFIED_AS`, and the three provenance-only edge types cannot connect
  further segments. The query-pattern classification layer is not
  implemented because no named patterns are approved. The existing reader
  still expands one undirected hop over any relationship type
  (`graph-evidence.ts:188-195`); it was not changed by this task.

### R-05 Depth policy (responsibility 2)

- **Definition:** results expose `maxDepth` and a `depthPolicy`; traversal
  starts with forward edges plus the explicit reverse patterns of R-04; a
  requested depth beyond the approved set returns `unsupported_depth`
  (V-11); a request is never silently shortened.
- **Required inputs:** requested depth; approved depth policy.
- **Conditions:** depth within the approved set; every step within R-04.
- **Expected output:** a result carrying `maxDepth` and `depthPolicy`, or
  V-11.
- **Evidence requirements:** schema version and the approved depth limit
  used.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:666-669`; V-11 (`:106`). Schema fact: the
  longest forward simple path from a `MedicineGroup` is two edges because
  the endpoint pairs have no forward edge out of the terminal labels
  (`graph-schema.ts:81-96`).
- **Implementation status:** IMPLEMENTED in the pure validator
  (`REASONING_MAX_DEPTH = 4`, `REASONING_DEPTH_POLICY`, `maxDepth` and
  `depthPolicy` in every result; deeper paths return `unsupported_depth`).
  The owner raised the approved maximum from two to four on 2026-12-04 for
  the 1–4-hop requirement; R-04 and the provenance-only terminal-hop rule
  still apply at every depth. Adapter integration is implemented in
  `packages/api/src/adapters/retrieval/graph-reasoning.ts`.

### R-06 Multi-hop query budget — generation side (responsibility 2)

- **Definition:** at most one query reformulation round is allowed for
  multi-hop questions, with a hard budget on searches and an explicit stop
  condition; unbounded retrieval loops are forbidden.
- **Required inputs:** the agent's search plan.
- **Conditions:** reformulation count ≤ 1; searches within the budget.
- **Expected output:** bounded search behaviour with a declared stop.
- **Evidence requirements:** diagnostics of searches performed.
- **Source:** `AGENTS.md:69`.
- **Implementation status:** the generation-side search budget is NOT
  IMPLEMENTED; the concrete reformulation/search numbers remain UNDEFINED
  (§5, U-06). The graph reader has a separate, measured adapter-side bound:
  `retrieval:graph:reasoning:benchmark` measured 32 directed queries for a
  targeted four-hop read and 60 for an unbounded one-to-four-hop read on
  2026-12-04. The transport timeout is 10 s and one bounded retry covers a
  transient non-JSON response. Unbounded four-hop p50/p95 was 7.62 s / 8.89 s,
  so the request path should pass an end id or cap `maxHops` at 2.

### R-07 Path validity (responsibility 3)

- **Definition:** a graph path is valid if and only if (a) every node and
  edge on it passes the published gate (G-01); (b) every edge matches its
  schema endpoint pair and direction (G-05); (c) every step is within the
  query-pattern allowlist (R-04); (d) the total depth is within the depth
  policy (R-05); (e) every identity is a canonical graph id (G-09).
- **Required inputs:** the full path with element properties.
- **Conditions:** all five clauses hold.
- **Expected output:** valid/invalid with the first failing clause and its
  reason code (RC-03 for gate failures, RC-04 for allowlist failures).
- **Evidence requirements:** lifecycle triple and direction on every cited
  element.
- **Source:** composition of G-01, G-05, G-09, R-04, R-05 (all sourced
  above).
- **Implementation status:** IMPLEMENTED and TESTED in
  `packages/modules/src/retrieval/reasoning/path-validation.ts`. The
  validator evaluates the clauses in order, returns the first failing
  clause with its code, reuses `validateGraphBatch` for schema and identity
  checks, and preserves the original graph records. Tests:
  `packages/modules/tests/retrieval-reasoning-path-validation.test.ts`
  (24 pass).

### R-08 Evidence requirements — provenance kinds (responsibility 5)

- **Definition:** two provenance kinds are required per claim —
  `registry_fact` (build ID, artifact hash, source ID, authority level,
  product key or row reference) and `text_span` (artifact ID, exact quote,
  offsets, quote hash). The appropriate kind is required per claim; a
  quote is never fabricated for a registry fact.
- **Required inputs:** claim type (registry fact vs text claim); the path
  and its provenance elements.
- **Conditions:** registry-fact claims must carry the registry chain
  (build identity, `REGISTERED_IN` → `Source {authorityLevel}`); text
  claims must carry exact spans.
- **Expected output:** evidence-bundle entries tagged with their kind.
- **Evidence requirements:** the kind-specific fields listed in the
  definition.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:684-688`. Ingredients exist today: build
  identity (`apply-registry-graph.ts:159-172`), mention spans + `textHash`
  (`kg/types.ts:86-104`), chunk provenance columns
  (`packages/database/src/schema/retrieval.ts:69-135`).
- **Implementation status:** IMPLEMENTED as a per-claim field validator in
  `packages/modules/src/retrieval/reasoning/evidence-provenance.ts`. It
  accepts exactly `registry_fact` and `text_span`, verifies the build
  identity, the `REGISTERED_IN -> Source {sourceId, authorityLevel}` chain
  and the product key for registry facts, and the artifact id, exact quote,
  local/document offsets and quote hash for text spans. Missing or unusable
  fields are returned as explicit issues; the input is preserved unchanged.
  Tests: `packages/modules/tests/retrieval-reasoning-evidence-provenance.test.ts`
  (22 pass). The runtime evidence bundle and its per-entry ids are
  implemented (R-10). Live text-span checking still needs an adapter that
  selects the full fields; the published reader currently returns only
  `evidenceId`, `artifactId`, `quote` and `entityId`
  (`graph-evidence.ts:37-43`). No adopted verdict exists for insufficient
  provenance beyond publication failure, so those issues carry
  `verdict: null` (U-04).

### R-09 Citation validation (responsibility 7)

- **Definition:** every claim is grounded in retrieved chunk identifiers;
  code validates each cited identifier against the retrieved/candidate
  set; a citation to a chunk that was never retrieved is a hard failure,
  not a formatting issue.
- **Required inputs:** the emitted citations; the retrieved candidate set.
- **Conditions:** each cited id ∈ the retrieved set.
- **Expected output:** citations pass, or the claim is rejected with
  `invalid_citation` (V-12); the invalid citation is never silently dropped
  while keeping the claim.
- **Evidence requirements:** the allowed id list and the emitted citation
  list.
- **Source:** `AGENTS.md:70` and `:289`; V-12 adopted definition (`:107`).
  The exact fallback form after rejection (evidence-only answer or
  abstention) is described only by the candidate scenario RS-12. General
  insufficiency is decided (U-04, §5.1: not a verdict, abstain with
  `verdict: null`); the RS-12 scenario review itself remains part of the
  U-07 review protocol.
- **Implementation status:** IMPLEMENTED at the output boundary.
  `packages/modules/src/retrieval/reasoning/output.ts` validates every
  structured citation id and every citation-shaped token in the model prose
  against the verified bundle; an unknown id returns the `invalid_citation`
  failure reason and the model prose is discarded in favour of the
  deterministic fallback. The conversational corpus path has its own
  validator (`packages/contracts/src/retrieval-citation.ts`) and harness
  `citation-guard` hook. `invalid_citation` is a fallback reason; the
  conclusion engine does not emit V-12 (see §4 R-13).

### R-10 Evidence-item ids and edge references (responsibility 5, 7)

- **Definition:** every evidence-bundle entry carries an evidence-item id;
  an edge is referenced as `(type, from, to, direction)`; the LLM cites
  bundle ids, not raw graph ids; code validates every citation against the
  bundle before display.
- **Required inputs:** the evidence bundle; the emitted citations.
- **Conditions:** cited ids ∈ bundle ids.
- **Expected output:** validated citations or V-12.
- **Evidence requirements:** the bundle with per-entry ids.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:744-747`. Fact: graph edges carry no `id`
  property (`graph-schema.ts:155-162`), which is why the reference tuple
  is required.
- **Implementation status:** IMPLEMENTED for the runtime bundle and its
  citation check. The bundle in
  `packages/api/src/adapters/retrieval/graph-reasoning.ts` assigns a stable
  `evidenceId` per entry and an edge reference
  `(type, from, to, direction)` for every path and registry-chain edge. The
  output validator (`reasoning/output.ts`) checks the model's bundle ids and
  prose citations against the verified set before display. The live verifier
  runs the bundle through the R-08 audit and R-13 conclusion and reached V-01
  in `retrieval:graph:reasoning:bundle`.

### R-11 Missing-evidence representation (responsibility 6)

- **Definition:** absence is represented with the adopted reason codes
  RC-01…RC-04; filtered counts are reported at least; unpublished
  properties are never leaked; a test can distinguish "absent" from
  "excluded"; absence is never presented as a negative fact (V-03, G-03).
- **Required inputs:** traversal outcome; gate decisions; allowlist
  decisions.
- **Conditions:** applies whenever no qualifying published edge/path
  exists.
- **Expected output:** V-03 (or V-08 when the only candidate failed the
  gate) with the applicable reason code and the filtered count.
- **Evidence requirements:** the reason code and, for filtered cases, the
  count only — never unpublished content.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:721-723`; V-08 (`:103`); KG.md invariant 4.
- **Implementation status:** IMPLEMENTED and TESTED in
  `packages/modules/src/retrieval/reasoning/evidence-audit.ts`
  (`detectMissingReasoningEvidence`). It returns V-03 with RC-01 when the
  build count for the type is zero, V-03 with RC-02 when the type is
  populated but no edge matches, and V-08 with RC-03 plus the filtered count
  when every matching candidate carries a complete but unpublished triple.
  A missing build count is reported as `missing_build_edge_count` instead of
  being read as zero, and a missing or unrecognized lifecycle triple is
  reported as unverifiable with `verdict: null`, never as an exclusion. No
  unpublished property is returned; only counts are. Absence is never
  presented as a negative fact. Tests:
  `packages/modules/tests/retrieval-reasoning-evidence-audit.test.ts`.
  Adapter integration is implemented: the Neo4j bundle loader supplies live
  paths, registry chains, build identity and build edge counts.

### R-12 Conflicting-evidence representation (responsibility 7)

- **Definition:** when two or more published claims disagree and both
  survive into the evidence bundle, the engine assigns `conflict` (V-07);
  both claims are shown with their sources, authority levels, row identity
  and provenance; no winner is chosen. If source-authority precedence is
  applied, the result is `preferred_by_policy` with both claims and the
  policy name — never a single unqualified value. The LLM never chooses.
- **Required inputs:** the disagreeing published claims with provenance.
- **Conditions:** claims comparable (same medicine, claim section, claim
  scope — per the implemented overlap conditions) and both published.
- **Expected output:** V-07 (or `preferred_by_policy`) with both claims and
  their provenance.
- **Evidence requirements:** each claim's source, authority level, row
  reference, observation state.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:709-712`; V-07 (`:102`); the implemented
  precedence policy `AUTHORITY_PRECEDENCE` (`authority.ts:91-98`) and
  overlap detection `findAuthorityOverlaps` (`authority.ts:227-337`).
- **Implementation status:** IMPLEMENTED and TESTED in
  `packages/modules/src/retrieval/reasoning/evidence-audit.ts`
  (`auditReasoningEvidenceClaims`). Two or more published claims with the
  same medicine, section, claim scope and field but different values are
  reported as V-07 with every claim's source, authority level, row
  reference, observation state and evidence ids; `winner` and `resolution`
  are `null` and no source-precedence rule is applied — the implemented
  `findAuthorityOverlaps` helper is deliberately not reused because it
  requires different authority levels and returns a preferred chunk, and
  ranking sources is not part of the adopted rule. A disagreement where one
  claim fails R-08/R-12 requirements is kept as a conflict review with
  `verdict: null` and its blocking issues, so no conflicting evidence is
  silently removed and no resolution is invented. Tests:
  `packages/modules/tests/retrieval-reasoning-evidence-audit.test.ts`.
  The claim inputs are assembled from the runtime evidence bundle and exact
  verified graph edges by
  `packages/api/src/adapters/reasoning/conclusion-bridge.ts`; the bridge
  returns `null` when it cannot build a complete input, so the runtime
  fallback stays explicit instead of inventing a claim.

### R-13 Deterministic verdict assignment (responsibility 8)

- **Definition:** verdicts are assigned by deterministic code from the
  evidence bundle using V-01…V-12 and RC-01…RC-04; the LLM only explains a
  verdict using verified evidence; the LLM's prose never overrides the
  verdict; every citation is code-validated (R-09/R-10); the system
  abstains when the evidence is insufficient.
- **Required inputs:** evidence bundle; the engine's rule evaluation.
- **Conditions:** a verdict is always code-assigned before any explanation
  is produced.
- **Expected output:** a verdict plus a validated explanation, or an
  abstention.
- **Evidence requirements:** only bundle entries (R-10).
- **Source:** `AGENTS.md:131` (code responsibilities), `:71` (abstention:
  "Abstain when the evidence is insufficient. A pharmacy assistant that
  answers a dosage question from parametric memory is a clinical safety
  incident"); design intent `docs/reasoning-evaluation.md:20-28`; the
  adopted vocabulary (§6).
- **Implementation status:** IMPLEMENTED and TESTED as the pure deterministic
  engine `packages/modules/src/retrieval/reasoning/conclusion.ts`
  (`evaluateReasoningConclusion`). Verdicts are assigned by code from the
  three validated inputs (R-07 path validation, R-11 absence detection,
  R-08/R-12 evidence audit) over a fixed, documented precedence; the
  applied rule, the reason code, the verdict id and the full trace are
  returned with the unchanged input. No model, clock or random source is
  involved, and repeated runs over the same input are byte-identical
  (tested). Abstention is the explicit no-label branch: `verdict: null`
  with the blocking reasons, because the adopted vocabulary has no
  insufficiency label (U-04). No confidence score or threshold exists and
  none was introduced. The LLM explanation of an assigned verdict is now
  implemented in `packages/api/src/reasoning/service.ts` and validated by
  `packages/modules/src/retrieval/reasoning/output.ts`; it consumes the
  runtime evidence bundle (R-10) and re-validates citations against it
  (R-09). V-02, V-04, V-05, V-06, V-10 and V-12 are never emitted because
  their derivation paths are UNDEFINED or unimplemented. Tests:
  `packages/modules/tests/retrieval-reasoning-conclusion.test.ts` (27
  pass). Adapter integration and the runtime evidence bundle are implemented;
  V-02, V-04, V-05, V-06, V-10 and V-12 remain unassigned because their
  derivation paths are still undefined or belong to Person 3/4.

### R-14 Multi-dossier semantics (responsibility 8)

- **Definition:** a product with more than one medicine dossier is valid
  multi-membership (V-06); both dossiers and both memberships are returned;
  it is never a conflict and never collapsed to one dossier; the answer
  may state that the product spans both dossiers.
- **Required inputs:** the product's `medicineIds` and its `HAS_PRODUCT`
  memberships.
- **Conditions:** memberships are published register facts.
- **Expected output:** V-06 with every membership edge.
- **Evidence requirements:** each membership edge with lifecycle and
  provenance.
- **Source:** Person 1 adoption 2026-12-04 of
  `docs/reasoning-evaluation.md:776-778`; V-06 (`:101`). Data exists today
  (`medicineIds` arrays, `registry-graph.ts:412-414`).
- **Implementation status:** IMPLEMENTED at the graph adapter. The adapter
  returns `multi_membership` with every dossier id and membership edge when
  all of a product's `medicineIds` are published and complete
  (`packages/api/src/adapters/retrieval/graph-reasoning.ts`; API test
  "reports complete multi-dossier memberships for all AUGMENTIN products").
  The conclusion engine does not derive V-06 from a path; that derivation
  remains open.

## 5. UNDEFINED register

No rule was invented to fill these; each entry names the missing decision
and its owner per `manifest.json` `open_questions`.

| Id   | Missing definition                                                                                                                        | Blocking decision (owner)                                        | Note                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U-01 | Truncation contract (`returned`, `total`, `truncated`, cursor) behind V-02                                                                | Q7 (Person 2)                                                    | V-02 is adopted; the contract fields are not                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U-02 | Ambiguity behaviour: return all candidates, ask a clarification, or intent-ranking; the exact/substring match-basis rule behind V-04/V-05 | Q4 (Person 2 with Person 1)                                      | Labels adopted; resolution behaviour decided by Person 2 and countersigned by Person 1 on 2026-12-04 (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| U-03 | Engine behaviour when the graph read fails                                                                                                | none recorded                                                    | Retrieval fails open to the hybrid result (`docs/KG.md` invariant 6); no verdict for an unreadable graph is defined anywhere                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U-04 | Verdict/behaviour when evidence is insufficient in general (beyond V-03)                                                                  | scenario review (RS-12 candidate)                                | Decided by Person 1 on 2026-12-04 (§5.1): insufficiency is not a verdict. No insufficiency label is adopted; the engine abstains with `verdict: null` and retains the blocking reasons. The RS-12 scenario review itself stays under U-07                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| U-05 | Structured output schema ownership                                                                                                        | Q10 (Person 3 with Person 4)                                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| U-06 | Concrete reformulation/search budget numbers behind R-06                                                                                  | none recorded                                                    | `AGENTS.md:69` defines the rule, not the numbers. The graph-reader side is measured (32 queries targeted 4-hop, 60 unbounded 1–4-hop) and is not the generation-side budget.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U-07 | Scenario-level expected results RS-01…RS-12                                                                                               | live `kg-v1` verification + review protocol                      | `manifest.json` records the current build `d13453fd…`, artifact hash and probe results; `reasoning:scenarios:verify` passes against the 2026-12-09 owner-override re-pin (CHK-140) with 48 facts, 486 properties and 0 failures. The earlier `ea87ae…` pin and `6225e7…` artifact are historical (CHK-124, CHK-129). Labels are `approved_with_owner_override` under the recorded 2026-12-04 project-owner override; scoring was enabled on 2026-12-07 and the review protocol is still unsigned.                                                                                                                                                                                                                                                                                                    |
| U-08 | Joint sign-offs on the adopted Q1/Q2/Q6/Q11 (with Person 2) and Q3/Q5/Q8 (with Person 3)                                                  | the named persons                                                | Recorded as Person 1 decisions on 2026-12-04 (§6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| U-09 | Lifecycle status of `:Evidence` nodes and `HAS_EVIDENCE` edges                                                                            | joint review (Person 2 with Person 1), owner-directed 2026-12-05 | The importer writes `unpublished/pending/quarantined` plus `schemaVersion = kg-v1`; `retrieval:graph:publish` requires the exact approval hash recorded on the import run and promotes them. The reviewed subset in `tooling/rules/approvals/graph-population/approval.json` was applied on 2026-12-05 and is now `superseded` (unsigned, checksums stale). The historical publication counts were 1,746 entities, 5,294 relationships, 23,444 Evidence nodes, 38,032 `HAS_EVIDENCE` edges and 3,344 `MENTIONS` edges, unverified in this checkout. `HAS_EVIDENCE` remains outside the nine structural `kg-v1` edge types; the validator still gates the attached entity. Person 1 countersigned the earlier no-lifecycle behavior on 2026-12-04 and countersigned this change on 2026-12-05 (§5.1). |

**Status update 2026-12-05.** U-01 (Q7), U-02 (Q4), U-08 and U-09 are no
longer undefined at the Person 2 boundary, and Person 1 countersigned Q4 and
the earlier U-09 behavior on 2026-12-04 (§5.1). U-04 is decided: general
insufficiency is not a verdict — no label is adopted, and abstention keeps
`verdict: null` with the blocking reasons retained. On 2026-12-05 the owner
required the producer to write the attachment lifecycle and snapshot schema;
the importer and the explicit publication stage now do so, superseding the
earlier no-lifecycle behavior. Person 1 countersigned that change on
2026-12-05 (§5.1). The historical ids stay in this table so implementation
logs and scenario manifest references remain stable. The register's remaining
open items are U-03, U-05, U-06, U-07 and the Person 3 agreements of U-08.

### 5.1 Person 2 decision record — 2026-12-04

Recorded by Person 2 (Chaima) against the implemented adapter and live probe.
These records adopt the contract; they do not approve scenario labels or
scores.

| Decision                  | Recorded behavior                                                                                                                                                                             | Status                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Q1 direction              | Forward traversal plus reverse only for `HAS_PRODUCT`, `CONTAINS_SUBSTANCE`, `CLASSIFIED_AS`; `REGISTERED_IN`, `PUBLISHED_BY`, `AUTHORIZATION_HOLDER` are terminal-only.                      | Accepted from Person 1’s adoption; Person 2 signature recorded.                                           |
| Q2 depth                  | Maximum four hops; every hop still obeys Q1 and the provenance-only terminal rule; depth 5+ returns `unsupported_depth`.                                                                      | Person 2 accepts and implements the owner’s raised depth.                                                 |
| Q4 ambiguity              | Resolve by exact canonical id, folded label, or folded alias; return every exact candidate with match basis and truncation; never substring-match or silently rank.                           | Person 2 decision recorded; Person 1 countersigned 2026-12-04.                                            |
| Q6 reason codes           | RC-01 `edge_type_unpopulated`, RC-02 `edge_not_present`, RC-03 `filtered_by_publication_gate`, RC-04 `edge_type_not_allowed`; filtered counts are reported without properties.                | Accepted from Person 1; adapter emits RC-03/RC-04 diagnostics and RC-01/RC-02 through the absence bundle. |
| Q7 truncation             | `returned`, `total`, `truncated`, deterministic `cursor`; `total` is null when truncated.                                                                                                     | Resolved by Person 2; implemented and tested.                                                             |
| Q9 observability          | Counts and reason codes only; candidate/filtered paths, unpublished nodes/edges, evaluated and skipped patterns; no unpublished content.                                                      | Resolved by Person 2; implemented and tested.                                                             |
| Q11 multi-dossier         | Multiple dossier memberships are valid multi-membership, never a conflict and never collapsed.                                                                                                | Accepted from Person 1; path/bundle readers preserve all memberships.                                     |
| U-09 attachment lifecycle | The importer writes complete candidate lifecycle + `schemaVersion` on `:Evidence`/`HAS_EVIDENCE`; the approved publication step promotes them; readers still gate the attached `GraphEntity`. | Implemented 2026-12-05 from the owner requirement; Person 1 countersigned 2026-12-05.                     |

Signatures:

```text
Person 2 (Chaima): 2026-12-04 — decisions recorded above
Person 2 (Chaima): 2026-12-05 — attachment lifecycle/schema implemented
                   and published through the approval-gated stage
Person 1 (adem):   2026-12-04 — countersigned Q4 and the earlier U-09;
                   decided U-04 (insufficiency is not a verdict;
                   abstention keeps `verdict: null` with the blocking reasons)
Person 1 (adem):   2026-12-05 — countersigned the U-09 attachment-lifecycle
                   and publication-stage change after fresh verification
Person 3:          Q3/Q5/Q8 remain outside this record
```

No confidence threshold is defined anywhere in the repository; none is
introduced here. Extraction artifacts carry numeric confidence values
(`KgMentionRecord.confidence`), but no approved threshold exists for them.

## 6. Approval record

Decisions taken by Person 1 (adem, project owner) on 2026-12-04 in the
work session, in answer to eight clarification questions:

1. Verdict vocabulary V-01…V-12 adopted as-is from
   `docs/reasoning-evaluation.md:94-107`.
2. Q1 traversal allowlist and direction adopted
   (`:650-654`) → R-04.
3. Q2 depth policy adopted (`:666-669`) → R-05.
4. Q3 provenance kinds adopted (`:684-688`) → R-08.
5. Q5 conflict policy adopted (`:709-712`) → R-12.
6. Q6 reason codes adopted (`:721-723`, code names from `:233-234, :346`)
   → RC-01…RC-04, R-11.
7. Q8 citation contract adopted (`:744-747`) → R-10.
8. Q11 multi-dossier semantics adopted (`:776-778`) → R-14.

Joint ownership caveat: `manifest.json` lists Q1/Q2/Q6/Q11 as "Person 2
with Person 1" and Q3/Q5/Q8 as "Person 1 with Person 3"; the adoptions
above are Person 1's decisions and joint agreement remains to be recorded
(U-08). The project owner subsequently requested four scoped
implementations on 2026-12-04, in order: the path validator
(R-04/R-05/R-07), the publication-status and evidence-provenance validator
(G-01/R-08), the missing, incomplete and conflicting evidence detection
(R-11/R-12), and the deterministic conclusions and verdict generation
(R-13 with R-01/R-02 composed in). All four scopes are implemented and
tested. The third request also moved the claim-scope vocabulary
(`ClaimScope`, `claimScopeForSource`, `NON_CLAIM_SECTIONS`) from
`authority.ts` into
`packages/contracts/src/retrieval-claim-scope.ts`, because the architecture
checker forbids the `@repo/modules` retrieval capability from importing the
`@repo/services` retrieval subpath directly, and the services retrieval
barrel is `server-only`. The vocabulary is now defined once and re-exported
by `authority.ts`, so the service's public surface is unchanged. No other
rule was implemented.

**Person 1 decision addendum, 2026-12-04 (Q4, U-04, U-09).** Recorded by
Person 1 (adem) after re-verifying the implemented behaviour against fresh
test runs on the current tree:

9. Q4/U-02 ambiguity behaviour — Person 1 countersigns Person 2's
   recorded decision: resolve by exact canonical id, folded label or
   folded alias; return every exact candidate with its match basis and
   the truncation flag; never substring-match; never silently rank.
   Verified against `packages/api/src/adapters/retrieval/graph-reasoning.ts`
   (52 passing tests, including "never accepts a substring match" and
   "returns every exact candidate so ambiguity remains visible").
10. U-04 general insufficiency — decided: insufficiency is not a verdict.
    No insufficiency label is adopted; the engine abstains with
    `verdict: null` and retains the blocking reasons
    (`conclusion.ts` precedence step 8; tested by "abstains on incomplete
    evidence and keeps the issues in the trace").
11. U-09 evidence-attachment lifecycle — the 2026-12-05 owner requirement
    supersedes the earlier no-lifecycle behavior. The importer writes
    `unpublished/pending/quarantined` and `schemaVersion = kg-v1` on every
    `:Evidence` node and `HAS_EVIDENCE` edge; `retrieval:graph:publish`
    requires the exact approval hash recorded on the import run and promotes
    an approved run to `published/approved/promoted`. The reviewed subset in
    `tooling/rules/approvals/graph-population/approval.json` was applied on
    2026-12-05 and is now `superseded` (unsigned, checksums stale). The
    historical publication counts are 1,746 entities, 5,294 relationships,
    23,444 Evidence nodes, 38,032 attachment edges and 3,344 `MENTIONS` edges;
    they are unverified in this checkout.
    The validator still gates
    the attached `GraphEntity`, and the publication step is tested with an
    injected client. Person 1's countersignature for this change is recorded in
    the 2026-12-05 paragraph below.

With these three records the register's open items are U-03, U-05, U-06,
U-07 and the Person 3 agreements of U-08. These contract decisions did not
promote a scenario label, but the manifest is not `awaiting_manual_review`:
it records `status: "manually_reviewed"`, `scoring: "enabled"`, and
`scenario_approval: "approved_with_owner_override"` for all 12 scenarios under
Person 4's 2026-12-04 owner override. Scoring was enabled on 2026-12-07 without
an owner-approval precondition; the override still waives Q3/Q5/Q8/Q10 rather
than performing those sign-offs.

**Person 1 countersignature, 2026-12-05 (the U-09 change).** Person 1
(adem) countersigned Person 2's 2026-12-05 attachment-lifecycle and
publication-stage change (commit `7584b0f`) after re-verifying the
implemented behaviour against fresh runs on the current tree:

12. U-09 change — verified: the importer writes the candidate triple
    `unpublished/pending/quarantined` plus `schemaVersion = kg-v1` on every
    `:Evidence` node and `HAS_EVIDENCE` edge, from the shared
    `GRAPH_CANDIDATE_EVIDENCE_RECORD` vocabulary
    (`kg/population/graph-publication.ts`); `retrieval:graph:publish`
    refuses a missing run, a non-completed run, an unapproved artifact and
    an approval hash that does not match the hash recorded on the import
    run, and only then writes `published/approved/promoted` plus the schema
    version on entities, structural relationships, evidence nodes and
    attachment edges; readers and the R-08 validator still gate the
    attached published `GraphEntity`, and `HAS_EVIDENCE` stays outside the
    nine structural `kg-v1` edge types. Fresh suites: `packages/api`
    228 pass / 1199 assertions (including "blocks a different approval and
    an incomplete run" and "writes the published lifecycle and schema on
    all four record kinds"), `packages/modules` 299 pass / 1470
    assertions. The manifest's `decision_record` carries the superseding
    behavior and this signature date.

**Person 1 countersignature correction, 2026-12-05 (scenario-manifest
status).** A read-only audit of this record found that the two paragraphs
above misstated the scenario manifest. Person 1 (adem) re-signed the
corrected record on 2026-12-05; the U-09 behavior signature in item 12 is
unchanged and remains valid:

13. Scenario-manifest status — the manifest is not
    `awaiting_manual_review`. It records `status: "manually_reviewed"`,
    `scoring: "disabled_by_owner_override"`, and `scenario_approval:
    "approved_with_owner_override"`; all 12 scenarios (RS-01…RS-12) were
    approved under Person 4's 2026-12-04 owner override, recorded in
    commit `c326ba6` (`manifest.json:5-6`, `:192-236`, `:442`). This
    countersignature did not
    itself promote a scenario label, and `scoring_contract.enabled` was
    `false` at that time. Scoring was later enabled on 2026-12-07 at explicit
    repository-owner direction; the manifest now records `scoring: "enabled"`
    and `scoring_contract.enabled: true`. The override waives Q3/Q5/Q8/Q10 for
    label acceptance only; it does not perform those sign-offs,
    `person_3_pending` still lists
    Q3/Q5/Q8, and Q10 remains outstanding in `open_questions`
    (`manifest.json:455`). The sentences saying no label was promoted and
    the manifest stays `awaiting_manual_review` were wrong and are
    superseded by this item.

## 7. Implementation status summary

Four scoped validators, one deterministic conclusion engine and one shared
vocabulary exist.

- `packages/modules/src/retrieval/reasoning/path-validation.ts` implements
  R-04 (edge-level direction policy), R-05 (depth policy) and R-07 (path
  validity) as a pure validator over `GraphNode`/`GraphEdge` records.
- `packages/modules/src/retrieval/reasoning/evidence-provenance.ts`
  implements G-01 (publication gate) and R-08 (per-claim provenance kinds)
  as pure field validators. A complete lifecycle triple outside the
  published gate maps to V-08/RC-03; a missing or unrecognized triple is
  unverifiable with `verdict: null` (U-04).
- `packages/modules/src/retrieval/reasoning/evidence-audit.ts` implements
  R-11 (missing-evidence representation with RC-01…RC-04, filtered counts,
  no leaked properties) and R-12 (conflicting-evidence representation with
  V-07, no winner, no precedence, and conflict reviews for disagreements
  whose provenance is incomplete). `publication.ts` is the shared lifecycle
  classification the validators use.
- `packages/modules/src/retrieval/reasoning/conclusion.ts` implements
  R-13 (deterministic verdict assignment) with R-01 and R-02 composed in:
  it validates the path, the absence check and the claims up front, then
  assigns V-01, V-03, V-07, V-08, V-09 or V-11 by a fixed documented
  precedence, or abstains with `verdict: null` when no adopted label
  applies. `REASONING_VERDICTS`/`REASONING_VERDICT_IDS` quote the adopted
  V-01…V-12 vocabulary so no verdict outside it can be emitted.
- `packages/contracts/src/retrieval-claim-scope.ts` owns the claim-scope
  vocabulary shared by the retrieval authority policy and the audit, so no
  rule exists in two versions.

R-04 has the implemented edge-level direction/allowlist policy and fixed
directed query generation for 1–4 hops; the named semantic query-pattern
classification layer remains unimplemented, which is why V-10 is never
assigned. The R-08/R-12 audit and the R-13 engine are fed by the implemented
runtime evidence bundle (R-10), including live graph rows, registry chains and
build edge counts. Citation validation (R-09/R-10) rejects an out-of-bundle
citation through the output validator and the conversational citation guard;
it remains a fallback reason (`invalid_citation`), never a conclusion verdict.
R-03 and R-06 remain partial as recorded above; every other rule in §4 is
implemented unless marked otherwise. The governing constraints in §3 are in
force through the retrieval code, the adapter and the scoped validators that
implement them.
