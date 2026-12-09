# Architecture analysis — Rule-Based Reasoning Engine surfaces

- **Owner:** Person 1 — Rule-Based Reasoning Engine (adem).
- **Date:** 2026-12-04.
- **Method:** direct source reads of the graph, retrieval, KG, benchmark and
  harness code plus targeted negative searches. Analysis only — nothing was
  implemented and no application file was modified.
- **Verdicts:** IMPLEMENTED = the concern exists in code with tests;
  PARTIALLY IMPLEMENTED = pieces exist but a documented part is missing or
  enforced only at prompt level; NOT FOUND = no code exists in the
  repository.
- **Execution checks for this analysis:** CHK-013 to CHK-019 in
  [`TEST-RESULTS.md`](./TEST-RESULTS.md).
- **Post-analysis note (2026-12-04):** this document records the state
  before the scoped graph-path-validation task. A pure validator now exists
  at `packages/modules/src/retrieval/reasoning/path-validation.ts`
  (R-04/R-05/R-07; 21 passing tests). It validated paths but did not derive
  conclusions at that point. The deterministic conclusion engine, the
  runtime evidence bundle, adapter integration and citation validation have
  since been implemented (`docs/REASONING-INTEGRATION.md`); the verdicts
  below record the 2026-12-04 baseline, not the current state.

## 1. Graph data structures and relationships — IMPLEMENTED

- Schema: `packages/modules/src/retrieval/kg/graph/graph-schema.ts` —
  `GRAPH_SCHEMA_VERSION = "kg-v1"` (`:16`), nine node labels
  (`GRAPH_NODE_LABELS`, `:23-33`), nine edge types (`GRAPH_EDGE_TYPES`,
  `:42-52`), fixed endpoint pairs (`GRAPH_EDGE_ENDPOINTS`, `:81-96`),
  canonical id prefixes (`GRAPH_ID_PREFIX`, `:123-133`), lifecycle triple on
  every node and edge (`GRAPH_COMMON_PROPERTIES :114-121`,
  `GRAPH_COMMON_EDGE_PROPERTIES :138-145`), and
  `validateGraphBatch()` (`:293-476`) with structural error codes
  (`duplicate-node`, `missing-endpoint`, `invalid-endpoint`, `self-loop`,
  `duplicate-edge`, …) and incompleteness warnings
  (`product-without-substance`, `product-without-class`, …).
- Builder: `packages/modules/src/retrieval/kg/graph/registry-graph.ts` —
  `buildRegistryGraph()` (`:316`) is deterministic (no model, no network,
  file header `:10-12`; test "is deterministic").
  `RegistryGraphInput` takes sources, medicines, products, documents
  (`:100-106`); `RegistryGraphReport` reports counts, coverage and warning
  counts (`:114-138`). `deriveRegistryMedicines()` (`:233-295`) summarises
  the name map by mode and flags ATC disagreement via `atcConflict`.
  Build-warning codes confirmed in code (`:345, :380, :423, :431, :542,
  :548, :554, :564, :653, :667, :690`): `medicine-atc-conflict`,
  `product-missing-identity`, `product-without-dci`,
  `combination-strength-unaligned`, `combination-class-not-assigned`,
  `product-class-unmapped`, `medicine-without-atc`,
  `product-class-dci-mismatch`, `medicine-without-product`,
  `document-missing-identity`, `document-unknown-source`.
  `RouteOfAdministration`/`HAS_ROUTE` stay empty because
  `RegistryProductInput.route` is "not present in `retrieval_products` yet"
  (`:70-71`); `MENTIONS` is declared but the registry build emits none
  (`docs/KG.md:111-113`).
- Entity-extraction vocabulary (candidate-only, approval-gated):
  `packages/modules/src/retrieval/kg/types.ts` — 21 `KG_ENTITY_TYPES`
  (`:14-36`), `KgMentionRecord` with UTF-16 span offsets and `textHash`
  (`:86-104`); store contract `KgStorePort` in
  `packages/modules/src/retrieval/kg/ports.ts:18-29`.

## 2. Graph traversal and path retrieval — IMPLEMENTED (one-hop retrieval expansion, not path reasoning)

- Reader: `packages/api/src/adapters/retrieval/graph-evidence.ts` —
  `readPublishedGraph()` (`:420-526`). The seed query (`ENTITY_QUERY`,
  `:163-210`) matches folded label/aliases by substring `CONTAINS`, counts
  `exactTerms`, orders by matched terms → exact → entity-type rank, and caps
  at `entityLimit` 24 (`DEFAULT_LIMITS :72-76`). Expansion is **one hop,
  undirected, over any relationship type**
  (`OPTIONAL MATCH (seed)-[relationship]-(neighbor)`, `:188-195`), gated on
  the published triple of both the neighbour and the relationship. The
  evidence query (`:212-229`) follows `HAS_EVIDENCE` to
  `Evidence {kind: "text_span"}` nodes. `graphMatchTerms()` (`:403-407`)
  folds terms, drops `GRAPH_STOPWORDS` (`:244-392`) and bare numbers.
  Neighbour score is `max(own, bestSeed * 0.5)` (`:457-468`); the same quote
  is counted once at the strongest entity (`:488-516`).
  `isPublishedGraphRecord` re-checks every row (`:442`, `:493`).
- Bridges: `packages/api/src/adapters/retrieval/graph-bridge.ts` —
  quote bridge joins `artifactId` + exact quote substring in
  `retrieval_chunks.content` (`loadChunks :80-109`, `strpos :87-92`);
  anchor bridge joins dossier ids with passage order from BM25 postings
  term matches, then `authority_level`, then ordinal
  (`loadChunksByMedicineIds :111-150`); `bridgeGraphEvidence :161-190`,
  `bridgeGraphAnchors :201-232`, `mergeGraphCandidates :235-250`. All
  retrieval filters, the active embedding model, and `injection_risk =
  false` are applied inside SQL before ranking.
- Composition: `packages/api/src/adapters/retrieval/graph.ts` —
  `createNeo4jGraphRetrieval()` (`:46-92`), candidate cap 30, chunk cap 200
  (`:43-44`); the service owns the hybrid fallback (comment `:27-30`).
  `packages/services/src/retrieval/retrieval.service.ts` fuses the arm by
  RRF and records `diagnostics.graphCandidates` (`:439`); it re-ranks the
  adapter's list as a correctness boundary (`:491-496`).
- What does **not** exist: a depth parameter, a direction policy, a
  relationship-type allowlist at read time, returned path objects, or any
  traversal beyond the single undirected hop (CHK-014).

## 3. Existing direct and multi-hop reasoning — NOT FOUND

> **Post-analysis note:** a pure path validator now exists (see the top
> note), but no component derives a conclusion from the graph. This
> section's finding is about conclusion generation, which remains absent.

- No component derives a conclusion from the graph. What exists are
  retrieval primitives: term→dossier resolution (anchors) and register-row
  lookup. `apps/harness/agent/tools/lookup_algerian_registry.ts` answers
  register facts (status, withdrawal, schedule, holder) with explicit
  prompt limits — "Never turn a register row into a clinical claim"
  (`:28-31`); `apps/harness/agent/tools/search_medical_corpus.ts` runs the
  fixed pipeline server-side and instructs abstention (`:104-106`).
- No multi-hop code exists anywhere in `packages/` (CHK-014). Direction and
  depth are undecided open questions Q1/Q2
  (`docs/reasoning-evaluation.md:639-671`), and the 12 scenarios
  RS-01?RS-12 were then unimplemented acceptance cases; the scenarios are now implemented and scored.

## 4. Publication status handling — IMPLEMENTED

- `packages/modules/src/retrieval/kg/population/graph-publication.ts` —
  vocabularies `GRAPH_PUBLICATION_STATES` (`:16-21`),
  `GRAPH_REVIEW_STATES` (`:25-31`), `GRAPH_OBSERVATION_STATES`
  (`:35-43`); the only servable triple `GRAPH_PUBLISHED_RECORD` =
  published/approved/promoted (`:55-63`); `isPublishedGraphRecord()`
  (`:78-84`).
- Two-layer enforcement: Cypher predicates plus the TypeScript re-check on
  every row (`graph-evidence.ts:19-23, :442, :493`). The registry build
  writes already-published records
  (`graph-schema.ts:graphCommonProperties :236-253`); the candidate importer
  deliberately writes records with no publication state until promotion
  (`graph-publication.ts:4-8`), and the reader ignores them (test: "drops
  candidate entities and evidence even when the fake returns them").
- Build identity: `packages/api/src/workers/retrieval/apply-registry-graph.ts`
  refuses a manifest/artifact `sha256` (`:161-164`), `schemaVersion`
  (`:168-169`) or `buildId` (`:171-172`) mismatch, stamps `buildId` /
  `updatedAt` on every written node and edge (`:138-147`), and prunes the
  previous build's records (`:248-260`).
- Extracted candidates need a recorded `status: "approved"` artifact with
  matching checksums before import
  (`population/graph-population.ts:68-93`;
  `packages/api/src/workers/retrieval/graph-import.ts` writes
  `HAS_EVIDENCE` only in that gated path, `:463, :479, :494`).

## 5. Evidence provenance — IMPLEMENTED (layered); registry-fact provenance kind undecided

- Index layer: `packages/database/src/schema/retrieval.ts` — documents carry
  `contentSha256`, `collectedAt`, `revisionDate`, `metadata` (`:60-67`);
  chunks carry `artifactId` (FK), `contentHash` (`:100`), `sourceId`,
  `sourceName`, `authorityLevel` (`:114`), `sourceUrls` (`:116-119`),
  `embeddingModel`/`embeddingRevision`, `injectionRisk` (`:123`), and
  timestamps; identity is auditable through `chunk_uid`, the identity
  history table (`:142-156`) and the legacy-id map whose status is
  `current|superseded|ambiguous` (`:162-177`).
- Citation layer: `packages/api/src/workers/retrieval/backfill-provenance.ts`
  backfills extraction completeness (EXTRACTED vs PARTIAL) so "a partial
  extraction was indistinguishable from a complete one when the agent cited
  it" (`:14-18`); the rendered `citationStamp` carries source, published and
  extracted dates (`packages/api/tests/retrieval-wire.test.ts:88-105`).
- Graph layer: every registry fact is traceable through `REGISTERED_IN` →
  `Source {authorityLevel}` plus the build's `buildId`
  (`registry-graph.ts`, `apply-registry-graph.ts:138-147`);
  `docs/KG.md:125-147` documents the build/apply/verify identity chain.
- Extraction-artifact layer: mentions carry exact UTF-16 spans + `textHash`
  (`kg/types.ts:86-104`); the offline evaluator validates text evidence and
  document provenance (`kg/evaluation/validate.ts:106-108`, functions from
  `kg/evaluation/evidence.ts`; test: "detects tampered evidence, duplicate
  IDs, and invalid self-relationships").
- NOT FOUND: the Q3 "provenance kinds" contract (`registry_fact` vs
  `text_span` per claim) — `Evidence {kind}` nodes exist in the schema
  (`graph-schema.ts:7`) and are written only by the approval-gated
  importer; no registry-fact provenance kind is defined in code, and Q3 is
  undecided (`docs/reasoning-evaluation.md:673-689`).

## 6. Missing evidence handling — PARTIALLY IMPLEMENTED

- Arm level: an empty or failed graph read returns no candidates and the
  hybrid result stands (`graph.ts:55`; invariant "fail open to hybrid",
  `docs/KG.md:45-47`; status recorded in `diagnostics.graph`).
- Build level: absence is under-claimed, never fabricated — empty
  `RouteOfAdministration` (`registry-graph.ts:70-71`), `MENTIONS` emitted
  by no registry build (`docs/KG.md:111-113`), combination products
  deliberately lose `CLASSIFIED_AS` (`docs/KG.md:115-123`).
- Prompt level: "If the corpus returns nothing, say so and do not answer
  from memory" (`apps/harness/agent/instructions.md:16`); "abstain when the
  returned passages do not answer the question"
  (`search_medical_corpus.ts:104-106`). Ambiguous brands are surfaced, not
  silently expanded (`packages/services/src/retrieval/expand.ts:22-26`,
  `MAX_AMBIGUOUS_ALIASES :33`; returned via
  `diagnostics.ambiguousAliases`, `retrieval.service.ts:451`).
- NOT FOUND: absence reason codes, the "filtered vs absent" distinction,
  and any `not_recorded` verdict — Q6 is undecided
  (`docs/reasoning-evaluation.md:715-725`); RS-03 was an unimplemented
  scenario at analysis time; it is now scored.

## 7. Conflicting evidence handling — PARTIALLY IMPLEMENTED

- `packages/services/src/retrieval/authority.ts` —
  `findAuthorityOverlaps()` (`:246-356`) deterministically detects
  comparable claims: shared medicine, shared claim section (catch-all
  `other` excluded, `:162-163`), same claim scope
  (`SOURCE_CLAIM_SCOPE :112-121` — register rows never clash with clinical
  prose), and ≥2 distinct authority levels. It reports `preferredChunkId`
  (lower level wins), `authorityGap`, and measured `numericDivergence`
  (`numericClaims :190-200`), capped at `MAX_OVERLAPS = 8` (`:160`). The
  file states it is "a deterministic hint, not a ranking change: the model
  sees both passages and applies the precedence rule" (`:242-245`).
- Delivery to the model: `retrieval.service.ts:432` returns
  `authorityOverlaps`; `AUTHORITY_PRECEDENCE` (`:80-87`) is embedded in the
  tool description and guidance
  (`search_medical_corpus.ts:35-40, :114-120` — "If they disagree, follow
  the lowest authorityLevel … If the only difference is that one source is
  silent, say so instead of inventing a conflict").
- Build-time conflict reporting: `medicine-atc-conflict` (mode kept,
  `registry-graph.ts:343-349`) and `product-class-dci-mismatch` (`:564`).
- NOT FOUND: a `conflict` verdict or any code that decides between claims;
  precedence is applied by the model under prompt rules. Q5 is undecided
  (`docs/reasoning-evaluation.md:703-713`); RS-05 is synthetic and was unimplemented at analysis time;
  it is now scored.

## 8. Existing conclusion or verdict generation ? NOT FOUND at analysis time (2026-12-04)

**Current status (2026-12-09):** implemented. The deterministic engine is
`packages/modules/src/retrieval/reasoning/conclusion.ts` and the runtime
bridge is `packages/api/src/adapters/reasoning/conclusion-bridge.ts`.

- At analysis time no production code emitted a conclusion label. The 12 candidate labels
  (`supported`, `not_recorded`, `conflict`, `invalid_citation`, …) exist only
  as proposals in `docs/reasoning-evaluation.md:89-107`. The word "verdict"
  in code belongs to the offline benchmark's human-owned review terminology
  (`packages/benchmark/src/evaluation/review.ts:144`, `grounding.ts:37-41`)
  — scoring, not generation. No rule engine, decision table, or path
  validator exists (CHK-013, CHK-014, CHK-016).

## 9. LLM-generated claims and citations — PARTIALLY IMPLEMENTED

- Runtime contract is prompt-level, not code-enforced:
  `search_medical_corpus.ts` instructs "never cite a chunkId that the tool
  did not return" (`:26-27`), demands verbatim `citationStamp` reproduction
  (`:103-113`), and returns passages whose citation is
  `{ chunkId, label }` (`retrieval.service.ts:422-425`; wire shape in
  `packages/contracts/src/retrieval.ts:257-300`). The wire can also carry the
  full candidate id list (`candidateChunkIds`,
  `retrieval.service.ts:456-465`). At analysis time no code validated the
  model's emitted citations at runtime (CHK-015); runtime validation now exists
  (see the post-analysis note).
- Deterministic citation validation EXISTS, but only in the offline
  benchmark: `packages/benchmark/src/evaluation/grounding.ts` —
  `parseCitations()` parses `[E1]` markers with `CITATION_PATTERN` defined
  beside the oracle prompt (`:17-24`);
  `computeGroundingSignals()` (`:42-60`) reports `invalid_citations`
  (markers not in the supplied evidence bundle), `uncited`, and
  `unsupported_numbers`; `computeGroundingSummary()` (`:81-113`) derives
  `citation_validity_rate`. The module states it is "not a faithfulness
  judge … A human reviewer still owns the authoritative citation and
  faithfulness verdict" (`:37-41`).
- NOT FOUND at analysis time: runtime validation of the harness agent's answers
  (RS-12 was then an unimplemented scenario; it is implemented and scored
  now) and the Q8 evidence-id contract for edges — graph
  edges carry no `id` property, only `(type, from, to)`
  (`docs/reasoning-evaluation.md:740-747`).

## 10. Existing tests — IMPLEMENTED for everything above; none for reasoning at analysis time

| Suite                                                                                                                                          | Covers                            | Example test names (quoted)                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/modules/tests/retrieval-kg-graph.test.ts`                                                                                            | schema, validation, builder       | "declares the nine labels and nine edges of kg-v1"; "rejects an edge whose endpoint pair is not allowed"; "is deterministic"; "summarizes one row per medicine and flags conflicting ATC codes"                                                                                              |
| `packages/api/tests/retrieval-graph.test.ts`                                                                                                   | reader, bridges, composition      | "drops candidate entities and evidence even when the fake returns them"; "expands one hop through a published relationship and halves the neighbour score"; "matches the exact quote inside the same artifact only"; "serves a registry anchor even when the graph has no document evidence" |
| `packages/services/tests/retrieval-authority.test.ts`                                                                                          | authority + conflict hints        | "separates registration sources from clinical sources"; "reports the numbers that diverge between the two passages"; "orders the most authoritative conflict first and caps the hint list"                                                                                                   |
| `packages/api/tests/graph-import.test.ts`                                                                                                      | approval-gated population         | "blocks publication without an approval artifact"; "rejects a plan when approval is absent or checksums changed"                                                                                                                                                                             |
| `packages/modules/tests/retrieval-kg-evaluation.test.ts`                                                                                       | artifact validation, gold         | "detects tampered evidence, duplicate IDs, and invalid self-relationships"; "reports unavailable metrics instead of fabricating a score when no gold labels exist"                                                                                                                           |
| `packages/api/tests/retrieval-wire.test.ts`, `apps/harness/tests/retrieval-client.test.ts`, `apps/harness/tests/search-medical-corpus.test.ts` | citation wire + stamp passthrough | "emits all four dates and the rendered citation stamp"                                                                                                                                                                                                                                       |
| `packages/benchmark/tests/evaluation/grounding.test.ts`                                                                                        | offline citation validation       | asserts `invalid_citations` lists                                                                                                                                                                                                                                                            |

Related suites: `retrieval-kg-{extraction,linking,relationships,population}.test.ts`,
`graph-evaluation.test.ts`, `neo4j-http.test.ts`,
`retrieval-graph-export.test.ts`, `retrieval-artifact-documents.test.ts`.
At analysis time no test file covered reasoning paths, verdicts, reason codes,
multi-hop traversal, or runtime citation validation; those suites now exist.

## 11. What did not exist at analysis time (2026-12-04)

The table records the 2026-12-04 baseline. The adapter integration, runtime
evidence bundle, LLM output/citation validation and multi-membership adapter
result have since been implemented; the remaining gaps are named in
`REASONING-RULES.md` ?6 and the scenario manifest.

Each row is a repository fact, matched to the open question that owns it in
`tooling/rules/eval/reasoning-scenarios/manifest.json`:

| Missing component                                           | Owner question | Evidence                                                                                                                                                                                         |
| ----------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Traversal allowlist/depth policy wired to a live traversal  | Q1, Q2         | policy exists as the pure validator (`reasoning/path-validation.ts`, R-04/R-05/R-07); the reader is still one undirected hop over any type (`graph-evidence.ts:188-195`); no adapter integration |
| Registry-fact provenance kinds as a runtime bundle contract | Q3             | kinds exist as the per-claim validator (`reasoning/evidence-provenance.ts`, R-08); `docs/reasoning-evaluation.md:673-689`; the evidence-bundle output (R-10) is not implemented                  |
| Conflict verdict as a runtime decision                      | Q5             | V-07 representation exists (`reasoning/evidence-audit.ts`, R-12) with no winner and no precedence; `authority.ts:224-225` still keeps retrieval precedence a hint                                |
| Reason codes wired to a live traversal                      | Q6             | RC-01…RC-04 exist and are emitted by the validators (`reasoning/evidence-audit.ts`); no adapter integration                                                                                      |
| Edge citation ids                                           | Q8             | edges carry no `id` property (`graph-schema.ts:155-162`)                                                                                                                                         |
| Multi-dossier semantics (multi-membership verdict)          | Q11            | data exists (`medicineIds` arrays, `registry-graph.ts:412-414`); no semantics code                                                                                                               |
| Runtime validation of LLM citations                         | RS-12          | only the offline benchmark validates (CHK-015)                                                                                                                                                   |
| Verdict labels as a runtime output schema                   | §3 candidates  | `docs/reasoning-evaluation.md:89-107` only; validators emit the adopted labels but no engine assigns them end to end                                                                             |

## 12. Analysis checks

Executed 2026-12-04; actual results in
[`TEST-RESULTS.md`](./TEST-RESULTS.md): CHK-013 (citation search),
CHK-014 (traversal search), CHK-015 (citation-validator search),
CHK-016 (conflict search), CHK-017 (builder warning-code literals),
CHK-018 (read-back of this document), CHK-019 (closing `git status`).
