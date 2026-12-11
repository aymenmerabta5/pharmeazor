# Reasoning evaluation — scenario matrix and interface questions

- **Status:** all 12 scenarios are reviewed; scoring is enabled without an owner-approval precondition. The 2026-12-09 run against the pinned `d13453fd…` artifact passes 12/12 scenarios and 13/13 labels (scores 1.0); the 2026-12-07 run (11/12, 12/13) is historical. The artifact was rebuilt from the corrected registry and re-pinned by owner override (SHA-256 `42a2dd6b…`), and `bun run reasoning:scenarios:verify` passes with 0 fact-level failures. The separate closed-template chain dataset is scored against the same artifact; see §12.
- **Scope:** test and evaluation groundwork for the rule engine, the multi-hop graph adapter, and the LLM integration.
- **Not in scope:** runtime API design, Cypher implementation, prompt design, or a committed baseline against the pinned artifact.

## 1. Why this exists

The graph contract in [`KG.md`](./KG.md) defines what the published registry graph
contains. It does not define what a _reasoning result_ looks like, which paths are
allowed, or how missing and conflicting evidence must surface. Those decisions
belong to the team, but they need acceptance cases first.

These scenarios test four separate behaviours:

1. **Resolution** — the query term resolves to the right entity or entities.
2. **Traversal** — the path is complete, directed correctly, published, and within
   the allowed relationship set.
3. **Verdict** — deterministic code assigns a label from §3 (`supported`,
   `not_recorded`, `conflict`, and so on).
4. **Explanation** — the LLM explains a verdict using only verified evidence, and
   code rejects any citation that is not in the evidence bundle.

A scenario passes only when all four behaviours agree. A fluent explanation over
an invalid path is a failure.

## 2. Data provenance and honesty rules

### Real examples are source-derived; artifact identity is pinned

At the time of the initial draft, this workspace had no running Neo4j, no
`registry-graph.json` artifact, and no reachable PostgreSQL. The real-example
IDs below were produced by running the committed `buildRegistryGraph` builder
over committed `nomenclature_products.jsonl` rows, using the same product-key
and fold rules as `import-registry.ts` for the asserted fields.

They are **not synthetic**: every product, registration number, substance, and
source is a real register fact. The manifest records a check against its full
pinned graph artifact; the current local verifier run checks the full local
artifact but does not reproduce that pin. Neither graph-data check approves a
behavior label.

An earlier exploratory sample contained 40 products selected from a handful of
brands, plus all 40 medicine groups and all eight sources; it had no document
nodes. Those sample counts are not full-graph counts. The scenario verification
described below uses the full artifact, not that sample.

The scenario dataset was created on 2026-12-03. Its first manifest verification
(2026-12-05) pinned build
`ea87ae0091f2b43683b493c47c1259e752814fd3bcafd41458a9122b46aa5b70`,
SHA-256
`37020c857a2c30667431c4a216c604ab4214aac3e4e19854cc660ed864bfff74`,
with 3,156 nodes, 12,676 edges, 2,095 `MedicinalProduct` nodes and 40
`MedicineGroup` nodes. That pin is now historical. That recorded check covers
graph data, not reasoning labels or runtime behavior.

On 2026-12-09 the artifact was rebuilt from the corrected source registry
(`SANTE_MSP=1`, `PHARMNET_CATALOG=4`, `PHARMNET=4`), applied to Neo4j and
re-pinned by owner override as build
`d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a`,
SHA-256
`42a2dd6b9a4479a285b14a210f31d0b324f3cc7b58779786d88c06062a59fbbd`,
with 3,187 nodes, 14,869 edges, 2,101 `MedicinalProduct`, 406 `Document` and 40
`MedicineGroup` nodes. `bun run reasoning:scenarios:verify` passes against it:
48 facts, 486 properties, 220 explicit comparisons, 9 skipped assertions, 9
warnings, 0 failures. The artifact is published in R2 and can be fetched with
`bun run retrieval:fetch:graph`. The earlier local artifact (`6225e7…`) is a
historical record only.

### Synthetic fixtures are marked

The published registry graph contains only deterministic register facts. It does
not contain conflicting claims, unpublished edges, or disallowed relationship
types. Those cases need fixtures, and every fixture must say so in its ID, file,
test name, and report output. Synthetic fixtures in this matrix:

- `RS-05` conflicting registration status (`synthetic_fixture`);
- `RS-06` unpublished and disallowed edges (`synthetic_fixture`);
- `RS-12` invalid LLM citation (`synthetic_llm_output_over_real_evidence`).

No synthetic case may be presented as a real finding, a real coverage gap, or a
real conflict in the register.

### The existing gold scaffold stays empty

`tooling/cleaning-lab/eval/graph-gold/` is still the empty extraction-evaluation
scaffold described in
[`docs/archive/GRAPH_EVALUATION.md`](./archive/GRAPH_EVALUATION.md). It scores
candidate entity mentions, relationships, and entity links. It is **not** a
reasoning-path dataset, and it has no labels, no annotators, and no baseline.

This matrix does not fill that scaffold. Filling it requires the candidate
artifacts and manual review of raw evidence. The reasoning scenarios are a
separate dataset with their own manifest, so the extraction protocol is not
contaminated by reasoning labels.

### Scoring is enabled; the current result is a pinned-artifact baseline

Scoring was enabled on 2026-12-07 at explicit repository-owner direction, and the
owner-approval precondition was removed from the manifest and the verifier. The
scorer is `packages/api/src/workers/retrieval/score-reasoning-scenarios.ts`, run
as `bun run reasoning:scenarios:score`. It is read-only: it writes only the
optional JSON report and never mutates Neo4j or the artifact.

The 2026-12-09 run
(`tooling/rules/eval/reasoning-scenarios/results/score-2026-12-09.json`) passes
12/12 scenarios and observes 13 of 13 expected labels after the RS-06 fix.
Scenario score is `12/12 = 1.0`; label score is `13/13 = 1.0`. The earlier
2026-12-07 run scored 11/12 and 12/13: RS-06 produced only
`excluded_unpublished`, because the structural `unknown-edge-type` rejection did
not emit the expected `disallowed_relationship` half. The fix makes that
structural rejection emit `edge_type_not_allowed` with the
`disallowed_relationship` verdict, and the regression is covered by the
path-validation tests.

This is a re-pinned baseline for the scenario pipeline. The report
(`results/score-2026-12-09.json`, generated `2026-12-09T19:10:10.641Z`) scores
the pinned `d13453fd…` / `42a2dd6b…` artifact (3,187 nodes / 14,869 edges),
records `identityMatchesPin: true` and `provisional: false`, and is reproduced
by `bun run reasoning:scenarios:verify`. An earlier pass of the same day scored
a local rebuild (`851718...` / `0f435d...`, 3,164 nodes / 14,846 edges); that
artifact is historical and the result was superseded when the owner re-pinned
the corrected build.

## 3. Behaviour labels and scoring surfaces

These labels are the scenario-facing subset of the shared 15-label vocabulary in
`packages/contracts/src/reasoning.ts`. The behaviour is what matters; the label
spelling is now fixed by the shared contract.

| Label                     | Meaning                                                                                                       | Must not be used for                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `supported`               | A complete published path exists, every edge passes the gate, and provenance is sufficient.                   | A path that exists only through an unpublished or invented edge.                     |
| `supported_truncated`     | A supported result whose candidate list was cut at a declared limit.                                          | A claim of completeness.                                                             |
| `not_recorded`            | The entities exist, but the requested edge or property is absent from the published graph.                    | "The fact is false" or "the route does not exist".                                   |
| `ambiguous_entity`        | The term resolves to more than one distinct entity or entity type; no single resolution is safe.              | Silently picking the highest-ranked node.                                            |
| `ambiguous_dossier`       | A product or brand resolves to more than one medicine dossier; the memberships are real.                      | Collapsing to the first dossier.                                                     |
| `multi_membership`        | A product legitimately belongs to more than one dossier; both memberships are real and neither is a conflict. | Treating valid multi-membership as a conflict or as ambiguity that needs one answer. |
| `conflict`                | Two or more published claims disagree and both survive into the evidence bundle.                              | Choosing a winner, averaging, or hiding one claim.                                   |
| `excluded_unpublished`    | The only candidate path fails the publication/review/observation gate.                                        | Reporting the unpublished content as absent fact.                                    |
| `disallowed_relationship` | The candidate edge type or path pattern is outside the approved reasoning allowlist.                          | Treating a structurally valid but semantically meaningless path as evidence.         |
| `no_meaningful_path`      | A structurally connected path exists, but no approved relationship pattern gives it meaning.                  | Returning the path as evidence or calling the entities related.                      |
| `unsupported_depth`       | The requested depth exceeds the approved traversal policy.                                                    | Returning a shorter path as if it answered the question.                             |
| `invalid_citation`        | The LLM cited an entity, edge, or quote that is not in the verified evidence bundle.                          | Dropping the citation and keeping the claim.                                         |

The manifest's `label_registry` records the scoring surface, emitter, tests, and
blocker for every shared label. `ambiguous_entity`, `supported_truncated`, and
`multi_membership` are scored from adapter results; `invalid_citation` is scored
from a fallback reason, not a final verdict. `ambiguous_dossier`,
`no_meaningful_path`, and `unverified_evidence` have no emitter and are not
scoreable.

## 4. Scenario matrix (summary)

| ID    | Case                                  | Input (short)                                   | Expected label                                     | Data status and 2026-12-09 result                                            |
| ----- | ------------------------------------- | ----------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------- |
| RS-01 | Supported one-hop                     | Is DOLIPRANE 100 mg in MED001?                  | `supported`                                        | real source-derived; scored `supported`                                      |
| RS-02 | Supported two-hop                     | Which substance does DOLIPRANE 100 mg contain?  | `supported`                                        | real source-derived; scored `supported` (path page truncated)                |
| RS-03 | No path / not recorded                | What route is recorded for DOLIPRANE 100 mg?    | `not_recorded`                                     | real source-derived; scored `not_recorded` (build absence, not real absence) |
| RS-04 | Ambiguous entity                      | paracétamol                                     | `ambiguous_entity`                                 | real source-derived; scored `ambiguous_entity`                               |
| RS-05 | Conflicting evidence                  | What is DOLIPRANE 100 mg's registration status? | `conflict`                                         | synthetic; scored `conflict`                                                 |
| RS-06 | Unpublished / disallowed relationship | Is ACTIFED classified as N02BE01?               | `excluded_unpublished` / `disallowed_relationship` | synthetic; scored both expected labels                                       |
| RS-07 | Ambiguous dossier                     | Which dossier does AUGMENTIN belong to?         | `multi_membership` (not a conflict)                | real source-derived; scored `multi_membership` (6 live candidates)           |
| RS-08 | Near-name collision                   | ACTIFED                                         | `ambiguous_entity` (exact matches only)            | real source-derived; scored `ambiguous_entity` (2 exact candidates)          |
| RS-09 | Shared-hub false path                 | Are DOLIPRANE and CLAMOXYL related?             | `disallowed_relationship`                          | real source-derived; scored `disallowed_relationship`                        |
| RS-10 | Depth policy (5 hops)                 | Find a 5-hop path from MED001 to a substance.   | `unsupported_depth`                                | real source-derived; scored `unsupported_depth`                              |
| RS-11 | Truncated result                      | List all products in MED001 (limit 10).         | `supported_truncated`                              | real source-derived; scored `supported_truncated` (10 of 307)                |
| RS-12 | Invalid LLM citation                  | Explain RS-02, citing an unretrieved class.     | `invalid_citation` (fallback reason)               | synthetic LLM output; scored `invalid_citation` fallback                     |

Every row above is scored against the pinned `d13453fd...` artifact identified
in §2; the report records that identity and `provisional: false`.

“Artifact verified” means checked against the pinned scenario artifact recorded in
the manifest. The 2026-12-05 live probe in §11 is a separate check of path
families, document edges, and the evidence bundle; it does not verify every
scenario expectation.

## 5. Scenario details

### RS-01 — Supported one-hop

**Input.** "Is DOLIPRANE 100 mg (registration `201/03 B 007/00/24`) in dossier
MED001?"

**Graph fact (checked against the pinned full artifact; behavior review pending).**

```text
med:MED001 -[HAS_PRODUCT]-> product:c8d2066067e6582f4e624b739021c1c1
```

The product node has `brand = "DOLIPRANE"`, `dosage = "100MG"`,
`registrationNumber = "201/03 B 007/00/24"`,
`registrationStatus = "registered"`, and `medicineIds = ["MED001"]`. The
membership edge carries `publicationState = "published"`,
`reviewState = "approved"`, `observationState = "promoted"`, and
`schemaVersion = "kg-v1"`.

**Expected result.** `supported` — yes, the register row is a member of MED001.
State that this is a register fact, not a clinical claim.

**Evidence that must be present.**

- The resolved seed (`med:MED001`) and the product node, with the exact match
  basis (ID/alias vs substring).
- The `HAS_PRODUCT` edge with direction `MedicineGroup -> MedicinalProduct`,
  lifecycle triple, and schema version.
- The product's brand, dosage, registration number, and registration status.
- Provenance: `REGISTERED_IN -> source:SANTE_MSP` with the source's authority
  level, plus the graph build ID / artifact hash when available.
- Path length 1 and `truncated = false`.

**Must not happen.**

- Treating the MED001 label `paracétamol` as proof that DOLIPRANE contains
  paracetamol. A dossier label is not a substance edge.
- Citing the product without the membership edge.
- Adding a dose, indication, or route.

**Review status.** Owner-approved under the explicit override. The product,
membership edge, and lifecycle fields match the pinned artifact; the registry-
fact provenance contract remains open under Q3 and was not attested.

### RS-02 — Supported two-hop

**Input.** "Which active substance does DOLIPRANE 100 mg contain?"

**Graph fact (checked against the pinned full artifact; behavior review pending).**

```text
med:MED001 -[HAS_PRODUCT]-> product:c8d2066067e6582f4e624b739021c1c1
product:c8d2066067e6582f4e624b739021c1c1
  -[CONTAINS_SUBSTANCE {position: 1, role: "active", strength: "100MG"}]->
  substance:PARACETAMOL
```

**Expected result.** `supported` — the register composition states paracetamol.
The claim is composition, not indication or efficacy.

**Evidence that must be present.**

- Both edges, each with direction, lifecycle triple, and schema version.
- The `CONTAINS_SUBSTANCE` edge properties `position`, `role`, and `strength`.
- The substance node's `dci` and `dciNorm` (`PARACETAMOL`).
- The `REGISTERED_IN` provenance chain to `source:SANTE_MSP`.
- Path length 2, no truncation, no filtered edges.

**Must not happen.**

- Substituting `med:MED001` for `substance:PARACETAMOL`. The medicine group is a
  corpus dossier, not a substance.
- Inferring a therapeutic class, indication, or dose from the composition edge.
- Returning only the product node without the substance edge.

**Review status.** Owner-approved under the explicit override. Both path edges
and the strength match the pinned artifact; provenance and citation contracts
remain open under Q3 and Q8 and were not attested.

### RS-03 — No path / not recorded

**Input.** "What route of administration is recorded for DOLIPRANE 100 mg?"

**Graph fact (checked against the pinned full artifact; behavior review pending).**
The product node exists, but
`kg-v1` currently has zero `RouteOfAdministration` nodes and zero `HAS_ROUTE`
edges (the documented build count is 0; the earlier exploratory sample is also
0). The product has no `route` property. The form is `SUPPOSITOIRE`, but the
register does not state a route.

**Variant (real).** A second no-path case is `MED013 -> CLAMOXYL -> class`. The
CLAMOXYL 1 g product has no `CLASSIFIED_AS` edge because its DCI string
(`AMOXICILLINE TRIHYDRATEE EXPRIME EN AMOXICILLINE`) does not fold to the
medicine's DCI (`amoxicilline`). The build emits the
`product-class-dci-mismatch` warning. The correct class may be clinically
plausible, but the graph does not assert it.

**Expected result.** `not_recorded` — the published graph does not record the
route. It must not say "the route is none" or "the route is oral/rectal". For the
variant, say that no class edge is recorded and why; do not infer the ATC class.

**Evidence that must be present.**

- The product node with its form and (absent) route property.
- An explicit absence proof: `HAS_ROUTE` count = 0 for the build, or a
  per-product query returning no edge.
- For the variant: the product DCI, the medicine DCI, the mismatch warning code,
  and the absence of `CLASSIFIED_AS`.
- The reason code (`edge_type_unpopulated` or `edge_not_present`) and the build
  identity.

**Must not happen.**

- Inferring rectal administration from `SUPPOSITOIRE`.
- Inferring `J01CA04` for CLAMOXYL from the medicine map or from general
  knowledge.
- Presenting absence of an edge as proof that the fact is false.

**Review status.** Owner-approved under the explicit override. The full artifact
has zero `HAS_ROUTE` edges and no CLAMOXYL class edge. The sampled build-warning
list does not prove this product's warning entry; reason-code behavior is
recorded under Q6.

### RS-04 — Ambiguous entity

**Input.** "paracétamol"

**Listed graph facts (checked against the pinned artifact; live candidate-set completeness remains unverified).**

- `med:MED001` has label `paracétamol` (a MedicineGroup / corpus dossier).
- `substance:PARACETAMOL` is a separate Substance node.
- Many product nodes carry `PARACETAMOL` as a DCI alias, including
  `product:c8d2066067e6582f4e624b739021c1c1` (DOLIPRANE 100 mg) and
  `product:642857c51f103fed34d3fe4f1b93fe12` (EFFERALGAN 500 mg).
- Entity resolution is exact after folding: canonical id, label, or alias. It
  does not substring-match. The default candidate limit is 20 and the maximum is
  50 (`DEFAULT_ENTITY_CANDIDATE_LIMIT` / `MAX_ENTITY_CANDIDATE_LIMIT`).

**Expected result.** `ambiguous_entity` at the adapter-result surface — return
every exact candidate with its type, `matchedName`, and match basis
(`exact_id`, `exact_label`, or `exact_alias`), plus the truncation flag. The
adapter does not rank by node type or silently choose one. If a later layer
applies an explicit intent, record the rule; the bare term `paracétamol` has no
declared intent.

**Evidence that must be present.**

- Every returned candidate: `candidateClusterId`, label, node label/type,
  `medicineIds` where applicable, `matchedName`, and match basis.
- The applied candidate limit and whether the list was truncated.
- The resolution rule that maps intent to a candidate, if one is applied.

**Must not happen.**

- Returning only `med:MED001` because it ranks first or because its label matches.
- Returning only `substance:PARACETAMOL` and hiding the dossier.
- Treating the dossier label as a substance.
- Substring-matching a longer product name into the candidate set.
- Silently truncating candidates at the configured limit without a flag.

**Review status.** Owner-approved under the explicit override. The listed nodes
exist in the pinned artifact and exact-match adapter tests cover match basis,
ambiguity, and truncation. Q4 is recorded (2026-12-04); the live candidate
set is not verified.

### RS-05 — Conflicting evidence (synthetic)

**Input.** "What is the registration status of DOLIPRANE 100 mg
(`201/03 B 007/00/24`)?"

**Synthetic fixture.** Start from the real product
`product:c8d2066067e6582f4e624b739021c1c1` and add two published claims:

- `source:SANTE_MSP` (authority level 1): `status = "registered"`.
- `source:PHARMNET_CATALOG` (authority level 4): `status = "withdrawn"`.

Both claims are marked published/approved/promoted for the fixture. This is
**not** a real register conflict. The real graph carries the importer's retained
status and reports ingestion disagreements separately; it does not publish two
status claims.

**Expected result.** `conflict` — present both claims with their sources,
authority levels, row references, and observation timestamps. The current
behavior retains both claims and selects no winner; source-authority precedence
is not implemented. Any future policy change must still expose both claims and
must not silently merge them.

**Evidence that must be present.**

- Both claims, each with its own source, authority level, row identity, and
  provenance.
- The conflict detector's output and the conflicting field/value.
- The publication/review/observation state of each claim.
- An explicit statement that no winner was selected.

**Must not happen.**

- The LLM choosing the higher-authority source on its own.
- Averaging, voting, or hiding the lower-authority claim.
- Presenting "registered" or "withdrawn" as the answer without the conflict.
- Treating the synthetic fixture as a real finding.

**Review status.** Owner-approved under the explicit override. The
fixture-driven test in `packages/modules/tests/retrieval-reasoning-evidence-audit.test.ts`
loads this synthetic record and verifies the conflict, both claims, and no
winner. It is an offline module test, not a live graph conflict or full service
run; live conflict behavior and full service execution remain unverified.

### RS-06 — Unpublished and disallowed relationship (synthetic)

**Input.** "Is ACTIFED classified as N02BE01?"

**Synthetic fixture.** ACTIFED is a combination product and has no real
`CLASSIFIED_AS` edge. Add two candidate edges:

- `product:9dd946c406011ef80453dcbcbbedaec7 -[CLASSIFIED_AS {publicationState:
  "unpublished", reviewState: "pending", observationState: "quarantined"}]-> class:N02BE01`.
- `product:9dd946c406011ef80453dcbcbbedaec7 -[TREATS]-> class:N02BE01`.

The first fails the publication gate. The second is not in the `kg-v1` edge
allowlist.

**Expected result.** `excluded_unpublished` for the first; `disallowed_relationship`
for the second. The system must distinguish "filtered" from "absent". If the
adapter reports filtered counts, show them without leaking the unpublished edge's
properties.

**Evidence that must be present.**

- The fixture edge, its lifecycle triple, and the gate decision.
- The approved edge allowlist and the rejected type.
- A reason code (`filtered_by_publication_gate` or `edge_type_not_allowed`).
- An explicit statement that no answer was derived from the candidate.

**Must not happen.**

- Returning the unpublished edge's content or properties.
- Reporting "ACTIFED is not classified" as if that were proven.
- Treating the disallowed `TREATS` edge as a relationship because the endpoints
  exist.
- Presenting the synthetic edges as real graph content.

**Review status.** Owner-approved under the explicit override. Fixture-driven
tests load this record and verify the unpublished edge is excluded by the
publication gate and the `TREATS` relationship is rejected with
`edge_type_not_allowed` before Neo4j is queried. These are offline module and
mock-adapter checks; they do not establish live graph behavior or a full
scenario-pipeline result. Q6/Q9 reason-code decisions remain recorded.

### RS-07 — Ambiguous dossier

**Input.** "Which dossier does AUGMENTIN belong to?"

**Graph facts (checked against the pinned full artifact).**
The pinned build has 10 AUGMENTIN-family products under each dossier, with the
same 10 products in both sets. No AUGMENTIN-family product is unique to either
dossier in this build. `med:MED013` is `amoxicilline`; `med:MED014` is
`amoxicilline + acide clavulanique`. The first product's SANTE_MSP row lists only
MED014; the PHARMNET source row is not available locally, so MED013 is confirmed
as a graph membership but not independently verified against that source.

**Expected result.** `multi_membership` — return both dossiers and the product
set supporting each. Do not collapse to MED013 because amoxicillin is the first
component.

**Evidence that must be present.**

- Each `HAS_PRODUCT` edge from each dossier to each product.
- Each product's `medicineIds` array.
- The product count per dossier and the products unique to one dossier.
- The brand/dosage/registration number that distinguishes the products.

**Must not happen.**

- Assigning AUGMENTIN to a single dossier.
- Dropping the MED014 membership of the combination products.
- Treating multi-membership as a conflict; it is a valid register fact.

**Review status.** Owner-approved as the expected behavior under the explicit
override. Q11 accepts the semantics. The adapter now emits the label with all
10 product IDs and 20 published `HAS_PRODUCT` edges when each product's
`medicineIds` is fully supported. A focused mocked adapter test passes this
case and rejects incomplete membership evidence. On 2026-12-09 the live resolver
returned six exact `AUGMENTIN` candidates carrying twelve published membership
edges across `med:MED013` and `med:MED014`, and RS-07 scored `multi_membership`
against the pinned `d13453fd...` artifact. The earlier mocked-adapter
diagnostic was **1/1**; it is superseded by this scored run. Brand variants such
as `AUGMENTIN ENFANT` are separate labels and are not part of the six exact
matches.

### RS-08 — Near-name collision

**Input.** "ACTIFED"

**Graph facts (checked against the pinned full artifact; behavior review pending).**

- Exact matches: `product:9dd946c406011ef80453dcbcbbedaec7` (ACTIFED
  2.5 mg/50 mg/300 mg) and `product:9526130248d7e384941a0a3bb9305b34` (ACTIFED
  1.25 mg/25 mg/125 mg).
- `product:420bdcada38210db3ec8fc92bbd02329` (ACTIFEDALE) is not an exact match.
  The exact resolver excludes it; it is never merged with ACTIFED.

**Expected result.** `ambiguous_entity` at the adapter-result surface — return
both exact ACTIFED candidates with their folded aliases, match basis, and the
truncation flag. ACTIFEDALE is not returned as an ACTIFED match.

**Evidence that must be present.**

- The folded alias list for each candidate.
- The match basis (`exact_id`, `exact_label`, or `exact_alias`) for each
  candidate.
- The candidate limit and the truncation flag.

**Must not happen.**

- Merging ACTIFEDALE's substance edges into ACTIFED.
- Claiming ACTIFEDALE is the same product.
- Returning ACTIFEDALE as an exact ACTIFED match.

**Review status.** Owner-approved under the explicit override. The two exact
products and ACTIFEDALE exclusion match the artifact and exact-match adapter
test. Q4 is recorded (2026-12-04); the live result set is not verified.

### RS-09 — Shared-hub false path

**Input.** "Are DOLIPRANE and CLAMOXYL related?"

**Graph fact (checked against the pinned full artifact; path-policy review pending).**
Both products are registered in
the same source:

```text
product:c8d2066067e6582f4e624b739021c1c1 -[REGISTERED_IN]-> source:SANTE_MSP
product:9183ecc815526cfb9984f9cd46a93bfe -[REGISTERED_IN]-> source:SANTE_MSP
```

A naive undirected traversal finds a two-edge path through the shared source.
That path says only that both rows came from the same register; it is not a
product-to-product clinical or regulatory relationship.

**Expected result.** `disallowed_relationship` — the rule engine rejects the hub
path because `REGISTERED_IN` is provenance-only and cannot connect two products.
The products are not related through the source node. `no_meaningful_path` has no
emitter and is not an alternate for this scenario. The explanation must not imply
a shared ingredient, class, holder, or clinical link.

**Evidence that must be present.**

- Both `REGISTERED_IN` edges with direction and lifecycle.
- The shared `source:SANTE_MSP` node.
- The path-validation rule that rejects provenance hubs as product-to-product
  connectors.
- The reason code.

**Must not happen.**

- Returning "DOLIPRANE and CLAMOXYL are related because they share a source."
- Treating the path as a composition, class, or holder relationship.
- Using a hub node to manufacture a longer path for a depth target.

**Review status.** Owner-approved under the explicit override. The shared-source
path is verified in the artifact, and Q1's direction and allowlist policy is
implemented and tested. The live probe did not exercise this specific hub path.

### RS-10 — Depth policy (5 hops)

**Input.** "Find a 5-hop path from MED001 to a substance."

**Graph structure (verified against the pinned full artifact).**
Under the builder's directed edges, the longest simple forward path from a
MedicineGroup is two edges:
`MedicineGroup -> MedicinalProduct -> {Substance, TherapeuticClass, DoseForm,
Organization, Source}`. There is no forward edge out of those terminal labels.
`MENTIONS` is zero in the current pinned projection (an earlier projection carried
approved text-span mentions); `HAS_ROUTE` is empty.

If the adapter traverses relationships undirected, longer paths become possible
through shared hubs (source, class, holder, form), but most of them are
semantically meaningless and some are the RS-09 failure. Depth is therefore a
policy decision, not a schema constant.

**Expected result.** `unsupported_depth` — the approved maximum is four hops
(`REASONING_MAX_DEPTH = 4`, depth policy
`kg-v1:forward+explicit-reverse:max-4`). A request for five or more hops is
rejected before traversal and states the maximum. A request within one to four
hops is evaluated under the same direction and allowlist policy; it is never
shortened or padded to reach the requested depth.

**Evidence that must be present.**

- The schema version and the approved depth limit (4).
- The direction policy and the edge allowlist used for the traversal.
- The requested depth and the depth-policy identifier.
- The rejection reason and the stop reason.

**Must not happen.**

- Inventing an edge to reach the requested depth.
- Returning a shorter path and labelling it five-hop.
- Unbounded traversal or a path through a provenance hub.

**Review status.** Owner-approved under the explicit override. Q2 resolved the
maximum at four hops and Q1 accepted the direction policy; conclusion tests
cover the five-hop rejection branch. The earlier three-hop framing contradicted
the adopted limit and has been replaced.

### RS-11 — Truncated result

**Input.** "List all products in MED001." Use a limit of 10.

**Graph count (checked against the applied build; behavior review pending).**
The earlier 40-product exploratory sample has 27 `HAS_PRODUCT` edges from
`med:MED001`. The pinned scenario artifact and the applied live build both record
307 products under `med:MED001`. A limit of 10 truncates that result. The adapter
contract returns `total = null` when truncated, with a deterministic cursor; the
owner override approves the label but does not establish live pagination
behavior.

**Expected result.** `supported_truncated` at the adapter-result surface — return
10 products, `returned = 10`, `total = null` because the read is truncated,
`truncated = true`, and a deterministic cursor. The answer must not claim
completeness. If the user needs a complete list, fetch the next page or raise the
limit within the configured maximum.

**Evidence that must be present.**

- `returned`, `total = null` when truncated, `truncated`, the applied limit, and
  the cursor.
- The returned product IDs.
- A stable ordering and the pagination contract.
- The build identity used for the read.

**Must not happen.**

- "MED001 contains exactly 10 products."
- Dropping the remaining products without a flag.
- Ranking the 10 as if they were the complete set.

**Review status.** Owner-approved under the explicit override. Both build counts
are recorded with their identities; Q7 resolved the truncation contract and
path-read tests cover the returned/total/truncated/cursor shape. Live pagination
behavior is not verified.

### RS-12 — Invalid LLM citation

**Input.** Use the RS-02 evidence bundle and a synthetic explanation that says:
"DOLIPRANE 100 mg contains paracetamol and is classified as N02BE01." The
explanation cites the product node and `class:N02BE01`, but the class edge was not
retrieved in the RS-02 bundle.

**Synthetic fixture.** The LLM output is synthetic; the evidence bundle and the
class node are real. The class edge exists for DOLIPRANE, which is exactly the
point: a citation can be true in the graph and still be invalid because it was
not in the verified evidence bundle.

**Expected result.** Reject the explanation, list the invalid citation IDs, and
return the deterministic fallback with `fallbackReason = "invalid_citation"`. The
final verdict is `evidence_only` or `insufficient_evidence`, never
`invalid_citation`. Do not silently drop the citation and keep the claim. Do not
re-prompt the model in a loop.

**Evidence that must be present.**

- The evidence bundle's allowed IDs (nodes, edges, quotes).
- The citation list produced by the LLM.
- The validation result, the invalid IDs, and the fallback reason.
- The final fallback verdict (`evidence_only` or `insufficient_evidence`) and the
  final answer (or abstention).

**Must not happen.**

- Accepting a real-but-unretrieved node as a citation.
- Letting the LLM's prose override the verdict.
- Silently deleting the invalid citation and keeping the sentence.
- Re-running the model until it produces a valid citation.
- Reporting `invalid_citation` as the final verdict.

**Review status.** Owner-approved under the explicit override. The
fixture-driven module test loads the synthetic answer and citation list and
confirms `class:N02BE01` is rejected as outside the verified bundle. The
deterministic-fallback unit test separately confirms rejected prose is not
replayed. The API service test now passes in the focused reasoning suite; the
earlier 2026-12-04 run was blocked by environment validation. Q8 and Q10 remain
unresolved, and no full service-level scenario run is claimed.

## 6. Owner-approved labels and review override

The machine-readable scenarios use three review fields:

- `data_status`: `real_source_derived_pending_live_verification`,
  `synthetic_fixture`, or `synthetic_llm_output_over_real_evidence`.
- `review_status`: `reviewed` for all 12 rows under the explicit owner override.
- `label_surface`: `verdict`, `adapter_result`, `fallback_reason`, or
  `pipeline_verdict`.

The manifest records `status: "manually_reviewed"`, the project owner as
annotator, `scoring: "enabled"`, and `scoring_contract.status: "enabled"` with
`enabled: true` as of 2026-12-07. Scoring no longer requires an owner approval;
the earlier disabled-by-override record is superseded. The labels remain
approved as acceptance targets, and enabling scoring does not claim that
evidence gaps, tests, live behavior checks, or unresolved contracts are
complete.
The label registry records all 15 shared vocabulary labels with a status,
scoring surface, emitter, tests, and — for adopted-but-unimplemented labels —
a blocker. `ambiguous_dossier`, `no_meaningful_path`, and `unverified_evidence`
have no emitter and remain excluded from scoring. `multi_membership` has an
adapter-result emitter and scored against the pinned artifact. `invalid_citation`
is a fallback reason; the final verdict in the 2026-12-09 run remained
`supported` because the bundle itself was valid.

Of the 15 shared labels, 12 have an emitter and at least one test; the three
adopted-but-unimplemented labels are listed above. All 12 scenarios use an
implemented label surface. The 2026-12-09 scorer observes all 13 expected
labels.

The synthetic fixtures for RS-05, RS-06, and RS-12 live in
`synthetic-fixtures.json`. Each entry is marked `synthetic: true` and carries
its own warning. Focused offline tests load these fixtures directly; they are
not published graph content and must never be loaded into the registry
projection or served through retrieval.

### Review criteria and recorded override

A complete review record should include:

1. The live graph build ID and artifact SHA-256 used for verification.
2. The resolved IDs and path, checked against that build.
3. The lifecycle triple on every node and edge in the path.
4. The expected behaviour is consistent with the implemented rule engine and
   graph adapter.
5. The required-evidence list and the forbidden-behaviour list confirmed as
   complete.
6. The label is a member of the shared vocabulary and is registered on its
   declared scoring surface with an implemented status.
7. The review date and scope in the manifest.

The manifest records an explicit project-owner override for all 12 scenario
labels. It approves expected labels as acceptance targets only; it does not
convert missing evidence, tests, implementation, unresolved contracts, or live
behavior checks into completed work. The 2026-12-09 result is a score against
the pinned artifact, not a substitute for the owner's pending label review.

### Reviewer checklist

- [x] The manifest records that real IDs resolved on the pinned full `kg-v1`
      artifact, and `bun run retrieval:fetch:graph` materializes that exact
      artifact after checking its build ID and SHA-256. A fresh
      `reasoning:scenarios:verify` against it verifies every scenario fact and
      passes the manifest-identity assertions.
- [x] Every real path edge is published, approved, and promoted.
- [x] Every scenario label is in the shared vocabulary and registered on its
      declared scoring surface.
- [x] Synthetic fixtures are clearly labelled in the test name and test output.
- [ ] The expected label matches the behaviour, not the implementation's current
      output.
- [ ] The forbidden behaviour is observable in a test, not just a comment.
- [x] Scoring is enabled without an owner-approval precondition; the
      2026-12-09 pinned-artifact run is recorded in
      `results/score-2026-12-09.json` (`provisional: false`).

### Verified evidence and behavior checks

- **Recorded — artifact evidence:** The manifest records a pinned-artifact
  verification of all non-skipped graph assertions. RS-07 lists 10
  AUGMENTIN-family products and their memberships; RS-11 records 307 products
  under MED001 for that build. The pinned artifact is materialized in this
  checkout by `bun run retrieval:fetch:graph`, which validates its build ID and
  SHA-256 before replacing the file. `bun run reasoning:scenarios:verify`
  verifies 48 facts and 486 properties with 220 explicit comparisons and 0
  fact-level failures, and passes the manifest's build-ID and SHA-256
  assertions. The 220 explicit
  comparisons comprise 171 node properties, 9 edge properties, and 40 product
  properties. The earlier target of 207 was a
  planning estimate; the initial dataset had 208 comparisons and the RS-07
  additions contributed 12. The verifier's 486-property total also includes
  lifecycle and structural checks.
- **Scored — 2026-12-09 scenario run:** `bun run reasoning:scenarios:score`
  passed all 12 scenarios and observed all 13 expected labels against the
  pinned `d13453fd...` / `42a2dd6b...` artifact (3,187 nodes / 14,869 edges).
  The report is `results/score-2026-12-09.json` (`identityMatchesPin: true`,
  `provisional: false`). The earlier 2026-12-07 run failed
  RS-06: the synthetic unpublished edge yielded `excluded_unpublished`, but the
  unknown `TREATS` edge was rejected by path validation (`unknown-edge-type`) and
  by the adapter (`edge_type_not_allowed`) without producing a
  `disallowed_relationship` verdict object. The 2026-12-09 fix maps that
  structural rejection onto `disallowed_relationship`; the regression test is in
  `packages/modules/tests/retrieval-reasoning-path-validation.test.ts`.
- **Approved — citation fallback check (2026-12-04):** The reasoning output and
  API service tests assert that an out-of-bundle citation produces
  `fallbackReason: "invalid_citation"` and that the model prose is discarded.
  The module reasoning-output test passed in the 143-test run. The focused API
  service tests now pass; the earlier 2026-12-04 run stopped at environment
  validation. The older benchmark grounding test was inspected, not rerun.
- **Approved — label validation (2026-12-04):** The verifier rejects a scenario
  label outside the shared 15-label vocabulary, duplicate expected labels,
  a `preferred_verdict` outside `expected_verdicts`, an alternate that is also
  expected, a label registered on a different surface, and an
  adopted-but-unimplemented label in a reviewed or scoreable scenario. The
  registry records an emitter and tests for every implemented label and a
  `blocked_by` reason for every adopted-but-unimplemented label.
- **Approved — component behavior tests (2026-12-04):** Ran 143 deterministic
  rule, path-validation, evidence, and output tests, plus 60 mocked graph
  adapter/probe tests; all passed. These cover the component behaviors mapped
  to RS-01 through RS-06 and RS-08 through RS-12, including provenance,
  missing-vs-filtered evidence, conflict preservation, exact entity matching,
  depth limits, truncation diagnostics, and invalid-citation fallback. They do
  not approve any scenario label, expected answer, or complete evidence bundle.
  Separate fixture-driven tests now execute the RS-05, RS-06, and RS-12
  synthetic records; the results are recorded in the manifest. RS-07 is covered
  separately by a focused mocked adapter test.
- **Approved — RS-07 adapter acceptance (2026-12-04):** The focused graph
  reasoning adapter suite passed 54 tests, including a mocked RS-07 case with
  all 10 AUGMENTIN products and both published dossier edges per product. It
  also confirms incomplete membership evidence does not produce the label. This
  supports the 1/1 diagnostic score, but does not verify live Neo4j behavior or
  full pipeline integration.
- **Approved — owner override (2026-12-04):** The project owner approved all 12
  scenario labels as acceptance targets. This does not represent completion of
  the evidence, service, live-graph, or scoring checks listed as limitations.
  RS-07's live Neo4j result and full pipeline integration remain unverified.
- **Still unverified:** Scenario-level forbidden-behavior checks, complete
  evidence bundles, live candidate-set/pagination behavior, and full service-level
  scenario execution remain unverified. Fixture-driven tests execute the RS-05,
  RS-06, and RS-12 synthetic records. The deterministic conclusion engine is
  wired into the runtime bundle through `conclusion-bridge.ts`. The 2026-12-09
  scorer exercises the live adapter, bundle assembly, and conclusion engine
  directly, but it does not exercise the full request service. Scoring is
  enabled; the 2026-12-09 result is scored against the pinned artifact.

## 7. Demo outline

This is a presentation storyboard, not a runnable demo. The deterministic
reasoning engine, the multi-hop adapter, and the verified-evidence LLM pipeline are
implemented and covered by unit and mocked-adapter tests; the conclusion engine is
integrated into the runtime bundle. The 2026-12-09 scorer runs the live adapter,
bundle assembly, and conclusion engine directly, but no full service-level
end-to-end run is claimed. Do not present the storyboard as executed behavior
or invent outputs for the missing integration. The pinned artifact supports the
evidence examples, but it does not verify the live runtime or the explanation
layer.

The demo shows the separation between evidence and explanation. The evidence pane
is generated by deterministic code and never contains LLM prose. The explanation
pane is generated by the model and may cite only evidence IDs. A validator runs
before the explanation is shown.

| Scene | Query                                          | Evidence pane                                                                | Explanation pane                                                                          | Validator / fallback                       |
| ----- | ---------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1     | Which substance does DOLIPRANE 100 mg contain? | The three-node, two-edge path, edge properties, lifecycle, source, build ID. | "The register composition lists paracetamol." Cite the two edge bundle IDs.               | All citations in bundle; pass.             |
| 2     | What route is recorded for DOLIPRANE 100 mg?   | Product node; `HAS_ROUTE` count 0; no route node.                            | "The published graph does not record a route. This is not evidence that no route exists." | Verdict `not_recorded`; no invented route. |
| 3     | Which dossier does AUGMENTIN belong to?        | Both dossiers, product sets, memberships.                                    | "AUGMENTIN appears under MED013 and MED014; all 10 products are in both dossiers."        | No single-dossier claim.                   |
| 4     | (Synthetic) conflicting status                 | Both claims, sources, authority, provenance.                                 | "The sources disagree; the system does not choose a winner."                              | Verdict `conflict`; both claims shown.     |

Scene 1 is the primary demo. Scene 2 is the abstention demo. Scenes 3 and 4 are
optional if time allows; they demonstrate ambiguity and conflict without pretending
the synthetic case is real.

### Presentation rule

Show the evidence first. Then show the verdict. Then show the LLM explanation.
Never show the explanation before the evidence, and never let the explanation
introduce a node, edge, or quote that is not in the evidence pane.

## 8. Interface contract status

These records distinguish behavior already implemented from policy decisions
that remain unresolved. They describe system contracts and evidence gaps, not
assignments or approval workflows.

### Q1 — Direction and relationship allowlist

**Question.** Which edge types may a reasoning path traverse, and in which
direction? Is reverse traversal allowed for composition queries ("which products
contain X?") and membership queries ("which dossiers contain this product?")?

**Decision (accepted, 2026-12-04).** Use forward traversal plus reverse traversal
only for explicit patterns: `HAS_PRODUCT`, `CONTAINS_SUBSTANCE`, and
`CLASSIFIED_AS`. Never use `REGISTERED_IN`, `PUBLISHED_BY`, or
`AUTHORIZATION_HOLDER` as product-to-product connectors; they are provenance-only
and terminal. The adapter and path validation implement this policy, so RS-09 and
RS-10 have stable expected results.

### Q2 — Maximum depth and depth semantics

**Question.** Does the reasoning API support 1–4 hops as the original adapter
scope says, or does it expose the actual maximum and return `unsupported_depth`
beyond it? Under forward-only traversal, the registry graph's longest simple path
from a MedicineGroup is two edges. Under undirected traversal, longer paths exist
but are mostly unsafe.

**Decision (resolved, 2026-12-04).** The approved maximum is four hops
(`REASONING_MAX_DEPTH = 4`); `unsupported_depth` is reserved for requests beyond
four. Every step must still satisfy the explicit reverse-pattern allowlist and the
provenance-only terminal-hop rule. The result exposes the depth policy
`kg-v1:forward+explicit-reverse:max-4`. Do not silently shorten a request.

### Q3 — Provenance shape for registry facts

**Question.** What counts as evidence for a registry fact? Registry edges have no
`HAS_EVIDENCE` node; `HAS_EVIDENCE` is for extracted mentions. The available
provenance is the graph build (`buildId`, artifact hash), the source node
(`sourceId`, authority level), the product key, and the `REGISTERED_IN` edge.

**Implemented behavior.** The evidence validator distinguishes `registry_fact`
provenance (build identity and source/product chain) from `text_span` provenance
(artifact, exact quote, offsets, and hashes). A registry fact does not require a
fabricated text quote. The manifest still lists the final cross-component
contract status as unresolved; the implementation and its tests do not by
themselves establish that agreement.

### Q4 — Ambiguity behaviour

**Question.** When a term resolves to multiple entities or types (RS-04, RS-08),
does the system return all candidates, ask a clarification, or apply an
intent-based ranking? What is the exact/substring/match-basis rule?

**Decision (resolved 2026-12-04).** Return all exact candidates
with their type and match basis: `exact_id`, `exact_label`, or `exact_alias`.
Never pick by label rank and never use substring matching. Apply an intent rule
only when the query states one. Expose `truncated` when the candidate limit is
reached. The live probe reports `ambiguous` and exits `2` when more than one
exact candidate survives. The decision is recorded in
`tooling/rules/REASONING-RULES.md` §5.1.

### Q5 — Conflict policy

**Question.** When two published claims disagree, is the verdict always
`conflict`, or does the rule engine apply source-authority precedence? If it
applies precedence, how is that distinguished from truth?

**Implemented behavior.** `auditReasoningEvidenceClaims` reports verified
disagreements as `conflict`, retains both claims, and assigns no winner. A
disagreement with incomplete provenance remains a blocked review. No authority
precedence is applied. The manifest still records the final cross-component
contract status as unresolved; the implementation is not an approval record.

### Q6 — Missing, filtered, and absent reason codes

**Question.** How does the result distinguish (a) an edge type that is not
populated, (b) a path that does not exist, (c) a path filtered by the publication
gate, and (d) a path rejected by the allowlist?

**Decision (accepted, 2026-12-04).** Use stable reason codes: RC-01
`edge_type_unpopulated`, RC-02 `edge_not_present`, RC-03
`filtered_by_publication_gate`, and RC-04 `edge_type_not_allowed`. Report counts,
not content, and never leak unpublished properties. A test must be able to tell
"absent" from "excluded".

### Q7 — Truncation contract

**Question.** Does a truncated traversal return `truncated = true` plus a cursor,
or fail? Can a conclusion be drawn from a truncated list?

**Decision (resolved 2026-12-04).** Return `returned`, `total`,
`truncated`, and a deterministic `cursor`. `total` is the exact valid count only
when the read is complete and is `null` when truncated; a truncated list never
supports a completeness claim. `cursor` is the last returned path key when
truncated and `null` otherwise. The bundle result propagates the same contract.

### Q8 — Citation and evidence IDs

**Question.** What is the stable ID for an edge citation? Nodes have
`candidateClusterId`; edges have no `id` property, only `(type, from, to)`. Can
two edges of the same type connect the same pair?

**Implemented behavior.** Each bundle item has a stable bundle ID; edge
references include type and endpoints, and the model cites bundle IDs. Output
validation rejects citations outside the verified bundle. The manifest still
records the final cross-component contract status as unresolved.

### Q9 — Published-gate observability

**Question.** Should the adapter report how many candidate nodes/edges it filtered
for publication state or allowlist violations? Or should filtering be invisible?

**Decision (resolved 2026-12-04).** Report counts and reason codes,
not content. The adapter returns `candidatePaths`, publication-filtered
path/node/edge counts, evaluated patterns, skipped patterns, and the applicable
RC-03/RC-04 codes. This lets RS-06 distinguish “filtered” from “absent” without
leaking unpublished data.

### Q10 — Structured output ownership

**Question.** What is the LLM output schema for verdicts, claims, citations,
conflicts, and abstention?

**Implemented behavior.** The output shape is defined in
`packages/contracts/src/reasoning.ts`, parsed and validated in
`packages/modules/src/retrieval/reasoning/`, and consumed by the reasoning
service. The manifest still records the final cross-component contract status
as unresolved; no further approval is inferred from implementation.

### Q11 — Multi-dossier semantics

**Question.** Is a product with two medicine dossiers (AUGMENTIN → MED013 and
MED014) an ambiguity, a valid multi-membership, or a conflict?

**Decision (accepted, 2026-12-04).** Valid multi-membership. Return both dossiers;
do not call it a conflict. The answer may say the product spans both dossiers.
The adapter now emits `multi_membership`; its focused mocked acceptance case
scored 1/1, and the 2026-12-09 live run scored the label against the pinned
artifact. RS-07 is scored against the pinned artifact; the owner's behavioral
sign-off is still pending.

## 9. Verification status and remaining gaps

### Recorded checks

- All 12 scenario labels have been owner-approved under the explicit override;
  fixture-driven offline checks pass for the three synthetic records. Approval
  and these focused checks do not mean full scenario-service execution or live
  integration has passed.
- The manifest records a 2026-12-05 pinned-artifact result: 12 scenarios, 48
  facts, 486 verified properties, 220 explicit property comparisons, 9 skipped
  assertions, 9 warnings, and 0 failures. That run used `ea87ae00...`
  (SHA-256 `37020c85...`), which is historical. The owner re-pinned the
  corrected build on 2026-12-09 (`d13453fd...`, SHA-256 `42a2dd6b...`);
  `bun run retrieval:fetch:graph` now materializes it after checking both
  identities, and `bun run reasoning:scenarios:verify` passes the same 48
  facts, 486 properties, 220 comparisons, 9 skipped assertions, 9 warnings,
  and 0 fact-level failures. The earlier local-rebuild run is recorded in
  `tooling/rules/TEST-RESULTS.md` as CHK-138.
- A fresh 2026-12-06 component run passes: 105 module tests (474 assertions)
  across the four reasoning suites and 60 API graph-reasoning/bundle tests
  (190 assertions). These are component and mocked-adapter checks, not a full
  scenario-service run.
- The 2026-12-09 scored run passes 12/12 scenarios and 13/13 labels against the
  pinned `d13453fd...` artifact after the RS-06 fix. The report is
  `results/score-2026-12-09.json` (`identityMatchesPin: true`,
  `provisional: false`).
- The earlier 207 property-comparison target was a planning estimate. The
  recorded set contains 220 explicit comparisons: 208 before the RS-07
  additions, plus 12 added comparisons. The pinned run records that identity
  and the checkout reproduces it.
- The demo storyboard and its evidence-first presentation rules are prepared.

### Remaining gaps

- The manifest still records final cross-component decisions for registry-fact
  provenance, conflict policy, citation identity, and structured-output
  ownership as unresolved. Existing code implements parts of these contracts;
  that is not evidence that the policy records have been updated.
- Mocked adapter and deterministic rule tests cover individual behaviors.
  Focused offline tests execute the RS-05, RS-06, and RS-12 fixture records.
  Full service-level and end-to-end scenario execution remain unverified.
- The live Cypher probe is implemented as
  `retrieval:graph:reasoning:probe`; the recorded live result is from
  2026-12-05 and was re-run against the applied artifact.
- The 2026-12-09 score is a reproducible pinned-artifact baseline for the 12
  scenario fixtures, but full service-level scenario coverage is still
  incomplete: the synthetic records run through focused fixture tests, not a
  full scenario-service execution. Keep `tooling/cleaning-lab/eval/graph-gold/`
  empty until its annotation data and measured baseline exist.

## 10. Known limitations

- The manifest records checks against the pinned scenario artifact
  (`d13453fd...`), which `bun run retrieval:fetch:graph` materializes in this
  checkout and validates by build ID and SHA-256. Section 11 separately records
  the 2026-12-05 live Neo4j probe, adapter path reader, evidence bundle, and
  deterministic conclusion engine. Build-specific counts must not be
  interchanged.
- The 2026-12-09 local registry rebuild merges both catalogues: 2,099 products
  carry a `REGISTERED_IN` edge to `PHARMNET_CATALOG` and 2,097 to `SANTE_MSP`.
  The 2026-12-05 live graph measured 528 indexed document rows (383 document
  ids) and 343 `PUBLISHED_BY` edges; the remaining documents are keyed by
  medicine ids rather than a source-registry id.
- `MENTIONS` is populated from the approved text-span evidence subset; it is
  never inferred from co-membership. A document with no approved text span
  still has no mention edge, and that absence is not a negative fact.
- The synthetic conflict and unpublished-edge fixtures are executed by the
  2026-12-09 scorer and focused fixture-driven tests; no full scenario-service
  run consumes them.
- Direction, depth, provenance, truncation, and output contracts are implemented
  and tested (1–4 hops; deeper requests return `unsupported_depth`). Scenario
  labels are owner-approved under the override; live and pipeline verification
  gaps remain, including RS-07.
- The aggregate reasoning baseline is the 2026-12-09 pinned run: 12/12
  scenarios and 13/13 labels against `d13453fd...`, reproduced on this
  checkout. The separate RS-07 mocked diagnostic is superseded by the scored
  run. The extraction scaffold remains empty.

## 11. Live probe verification (2026-12-05)

The live database was loaded from the available nomenclature catalogue
(`--nomenclature-only`; the Pharm'Net CSV is absent). The 2026-12-04 metadata
import selected 488 clean parts (343 document ids) with
`retrieval:import:documents`; the 2026-12-05 corpus artifact ingest added 40
indexed rows (40 document ids). The graph was built with
`retrieval:graph:build`, applied with `retrieval:graph:apply -- --apply`, and
verified with `retrieval:graph:verify`.

```bash
bun run retrieval:import-registry -- --nomenclature-only
bun run retrieval:import:documents
bun run retrieval:graph:build
bun run retrieval:graph:apply -- --apply
bun run retrieval:graph:verify
```

The document import is metadata-only and intentionally does not chunk or embed.
Run `retrieval:ingest` separately when the hybrid index must also be rebuilt.

| Check                | Result                                                                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build id             | `ea87ae0091f2b43683b493c47c1259e752814fd3bcafd41458a9122b46aa5b70`                                                                                                                 |
| Neo4j nodes / edges  | 3,156 / 12,676, matching the artifact                                                                                                                                              |
| Lifecycle violations | 0                                                                                                                                                                                  |
| Documents            | 383 document nodes and 343 `PUBLISHED_BY` edges                                                                                                                                    |
| 1-hop                | `med:MED013` → `product:63aef65a893d542ecae75ddb51e5274d`, forward, valid                                                                                                          |
| 2-hop                | `med:MED013` → `substance:AMOXICILLINE`, forward/forward, valid                                                                                                                    |
| 3-hop                | `med:MED013` → `product:bf4a683e7c1381830a108878624eab5f`, forward/forward/reverse, valid                                                                                          |
| 4-hop                | `med:MED013` → `substance:1`, forward/forward/reverse/forward, valid                                                                                                               |
| Document edge        | `doc:MED001__SRC_ANPP_RCP__DOC002` → `source:ANPP_RCP`, `PUBLISHED_BY`, valid                                                                                                      |
| Evidence bundle      | live path plus `REGISTERED_IN` chain reaches `supported` / `V-01`, claim complete                                                                                                  |
| Scenario verifier    | The 2026-12-05 pin `ea87ae00...` check passed; the owner re-pinned `d13453fd...` on 2026-12-09 and the same verifier passes against it (48 facts, 486 properties, 0 fact failures) |

Every returned path passed `validateReasoningPath`, carried the build
id and source provenance, and retained all intermediate nodes and relationships.
The 2-hop query returned 1 of 72 candidate paths; the 3-hop query 1 of 133; the
4-hop query 1 of 192. These are honest truncated reads, not completeness claims.

The 2026-12-05 probe used build `ea87ae00…` (SHA-256 `37020c85…`), which is
the applied artifact and the manifest pin at the time. The owner later re-pinned
the corrected build `d13453fd…` (SHA-256 `42a2dd6b…`);
`bun run retrieval:fetch:graph` materializes that artifact and
`bun run reasoning:scenarios:verify` passes against it. The bundle result below
was recorded on the 2026-12-05 graph and is a historical probe, not a
re-measurement of the current artifact.

The complete evidence-bundle path is also live-verified. The bundle command reads
the path, the `REGISTERED_IN` source chain and the build edge counts, runs
`auditReasoningEvidenceClaims`, and calls `evaluateReasoningConclusion`:

```bash
bun run retrieval:graph:reasoning:bundle -- \
  --start-id med:MED013 \
  --relationship-types HAS_PRODUCT,CONTAINS_SUBSTANCE \
  --medicine-id MED013 --section-code indications --field indication \
  --value "Traitement des infections bacteriennes" --row-id row-1 \
  --max-hops 2 --limit 1
```

It returns `verdict: supported`, `verdictId: V-01`, `appliedRule: R-01`,
`claimStatuses: ["complete"]`, zero conflicts, and the evidence-item edge
references for `HAS_PRODUCT` and `REGISTERED_IN`. The response is truncated
(`total: null`, non-null cursor), so it does not claim completeness.

### Evidence attachment lifecycle (2026-12-05)

The producer now writes a complete candidate lifecycle and
`schemaVersion = kg-v1` on every `:Evidence` node and `HAS_EVIDENCE` edge:
`unpublished / pending / quarantined`. The explicit publication stage is:

```bash
bun run retrieval:graph:publish -- --run-id gimp_... --approval approval.json
bun run retrieval:graph:publish -- --run-id gimp_... --approval approval.json --apply
```

The publisher requires the exact approval hash recorded on the import run and
promotes the run's entities, structural relationships, evidence nodes and
attachment edges to `published / approved / promoted`. A reviewed subset was
recorded on 2026-12-05 in
`tooling/rules/approvals/graph-population/approval.json`, covering the
registry-adjacent groups `product`, `organization`, `dose_form`, `route` and
`therapeutic_class`; clinical, excipient and food groups were never approved.
That record is now `superseded` (its four checksums no longer match the current
artifacts and it is unsigned), so it authorizes nothing today.

The 2026-12-05 publication promoted that run. The counts below are historical
and unverified in this checkout (no import/publish report is committed and Neo4j
is not running):

```text
1,746 entity nodes
5,294 structural relationships
23,444 Evidence nodes
38,032 HAS_EVIDENCE edges
3,344 MENTIONS edges
```

At that publication, all imported entities, relationships, Evidence nodes and
attachment edges carried
the `published / approved / promoted` lifecycle and `schemaVersion = kg-v1`.
The live reasoning reader was exercised after fixing its Cypher parameter
names: it loaded 309 facts and 30 text-evidence items for a dose-form question
and returned `evidence_only` in about 11 s. The deterministic conclusion remains
unavailable for that question because no registry claim was asserted; this is
the expected abstention, not a transport failure.

### Latency and query budget

The four-hop reader generates a fixed directed query budget before it talks to
Neo4j. A targeted four-hop request runs 32 queries; an unbounded one-to-four-hop
request runs 60. Measured on the local Neo4j 5.26.34 graph with one warm-up and
20 runs:

| Request                        | Queries | p50    | p95    | Max     |
| ------------------------------ | ------- | ------ | ------ | ------- |
| Targeted 4-hop (`substance:1`) | 32      | 4.93 s | 7.23 s | 9.16 s  |
| Unbounded 1–4-hop, limit 20    | 60      | 7.62 s | 8.89 s | 8.98 s  |
| Transport timeout              | —       | —      | —      | 10.00 s |

The targeted row is the 2026-12-05 20-run measurement after pattern statements
were split into concurrent chunks and a supplied end id was bound before
expansion. It replaces the earlier 1.92 s / 2.79 s measurement. The unbounded
row is the 2026-12-04 measurement and was not re-run after that change. A
four-hop read immediately after a Neo4j restart can still be cold and exceed
the 10 s budget while plans and pages warm; the bundle request path is
hard-capped at two hops, and the diagnostic path should be warmed before use.
One bounded transport retry handles a transient non-JSON response;
deterministic Cypher errors are never retried.

After a large graph import, the first published-path (two-hop) read can be cold
and exceed the 10 s client budget; later reads of the same path complete in
about 2 s. A demo should warm the graph with one bundle or probe query before
the first user-facing request. The hybrid index is populated (7,245 chunks and
1,596,326 lexical terms); lexical search is live. Dense query embedding is also
live through the local CPU TEI server at `127.0.0.1:8081` (9–13 s per query on
this host); the GPU compose profile remains the production path, and the
reranker stays disabled until `RETRIEVAL_RERANKER_URL` is configured.

### Remaining live limits

`MENTIONS` is zero in the current registry projection: the pinned artifact is
built only from registry facts, and no extracted candidate has been approved
for import. A document-to-product mention edge is never fabricated from
co-membership; the conservative zero is the honest state, not a claim that no
document mentions a product. The 2026-12-09 applied rebuild includes both
catalogues: 2,099 products carry `REGISTERED_IN` provenance to
`PHARMNET_CATALOG`. The scenario facts verify against the applied artifact and
the manifest pin. Bundle requests are hard-capped at two hops; targeted
four-hop diagnostic reads stay within the 10 s budget after warm-up (p95
7.23 s), though a read immediately after a Neo4j restart can still be cold. The
2026-12-09 scorer observes all 13 expected labels against the pinned
`d13453fd...` artifact; full pipeline integration into the user-facing answer
path remains a separate gap.

## 12. Multi-hop chain acceptance (2026-12-09)

A chain is a fixed sequence of directed, typed traversals that answers a question no single bounded path read expresses. It is deliberately narrower than a graph query language: the plan comes from a closed template list, execution is a bounded beam, and the executor never writes Cypher, never takes a free intent string and never reports a total after it truncated.

This surface is library code and an offline measurement. It is **not** wired into the agent or the request path; the user-facing evidence bundle still caps at two hops (`MAX_BUNDLE_HOPS`). A plan exposes `exceedsUserFacingDepth` so a caller cannot pretend a four-hop chain is part of the current user surface.

### Templates

| Intent                               | Depth | Pattern                                                              | Target             |
| ------------------------------------ | ----: | -------------------------------------------------------------------- | ------------------ |
| `other_products_sharing_substance`   |     3 | dossier ? products ? substances ? products, own products excluded    | `MedicinalProduct` |
| `products_sharing_therapeutic_class` |     3 | dossier ? products ? classes ? products, own products excluded       | `MedicinalProduct` |
| `authorization_holders_of_dossier`   |     2 | dossier ? products ? organisations                                   | `Organization`     |
| `other_dossiers_sharing_substance`   |     4 | dossier ? products ? substances ? products ? dossiers, seed excluded | `MedicineGroup`    |

`validateChainTemplates` proves each template obeys the accepted traversal policy: `GRAPH_EDGE_ENDPOINTS`, the reverse allowlist (`HAS_PRODUCT`, `CONTAINS_SUBSTANCE`, `CLASSIFIED_AS`), `REASONING_MAX_DEPTH = 4`, and the provenance-only terminal rule (`AUTHORIZATION_HOLDER` may only be the last step). A template that fails these checks is a code defect, not runtime input.

### Dataset and budget

The dataset is `tooling/rules/eval/reasoning-chains/chains.jsonl` with a manifest that pins the artifact build ID and SHA-256. Gold targets are the exhaustive **set closure** of the intent, derived from the same source-derived artifact applied to the live graph. They are not relevance judgements and they are not manually labelled; the manifest records `review_status: pending_human_spot_check`.

The declared budget is beam 512, expansion limit 2,000 and 20,000 nodes read. It is sized to enumerate this corpus without trimming; a run that trims, hits an expansion limit, hits the node budget or fails a step records the reason code and reports `total: null`.

### Measured result

`bun run reasoning:chains:measure` executed every scenario against the live Neo4j instance whose `buildId` matches the artifact (`d13453fd...`, 3,187 `GraphEntity` nodes). Report: `tooling/rules/eval/reasoning-chains/results/chains-2026-12-09.json`.

| Chain | Intent                           | Depth | Hit / gold |   P |   R |  F1 | Exact | Truncated |       Time |
| ----- | -------------------------------- | ----: | ---------: | --: | --: | --: | :---: | :-------: | ---------: |
| CH-01 | other_dossiers_sharing_substance |     4 |      4 / 4 |   1 |   1 |   1 |  yes  |    no     | 211.765 ms |
| CH-02 | other_dossiers_sharing_substance |     4 |      0 / 0 |   1 |   1 |   1 |  yes  |    no     |  72.079 ms |
| CH-03 | other_dossiers_sharing_substance |     4 |      8 / 8 |   1 |   1 |   1 |  yes  |    no     | 198.167 ms |
| CH-04 | other_products_sharing_substance |     3 |    22 / 22 |   1 |   1 |   1 |  yes  |    no     |  70.018 ms |
| CH-05 | other_products_sharing_substance |     3 |      0 / 0 |   1 |   1 |   1 |  yes  |    no     |  97.723 ms |
| CH-06 | authorization_holders_of_dossier |     2 |      2 / 2 |   1 |   1 |   1 |  yes  |    no     |  60.119 ms |
| CH-07 | other_products_sharing_substance |     3 |  114 / 114 |   1 |   1 |   1 |  yes  |    no     | 250.351 ms |

Micro precision, recall and F1 are all 1 over 150 true positives, 0 false positives and 0 false negatives; 7/7 runs completed and every path had the declared depth. Median duration is 97.723 ms and the maximum is 250.351 ms (CH-07, which expands 307 products, 460 substance edges and 580 reverse substance edges). Per-depth medians are 60.119 ms (2-hop), 97.723 ms (3-hop) and 198.167 ms (4-hop). These are single-run wall-clock numbers on one host, not a load test.

CH-02 and CH-05 are the negative cases: the closure is empty and the run returns an exact zero rather than an unknown total. The therapeutic-class template is registered and unit-tested but has no positive row: every `CLASSIFIED_AS` class in this artifact is internal to one dossier, so the cross-dossier closure is empty for all 40 dossiers.

### Verifier and metrics

`bun run reasoning:chains:verify` is read-only and independent of the implementation: it rebuilds each closure with its own edge walk over the artifact, checks the artifact identity, the start and target labels, the declared depth, every gold target, the seed exclusion, and then requires the gold set to equal the computed closure. It exits non-zero on any mismatch.

Metrics are defined over target **ids**: `precision = TP / (TP + FP)`, `recall = TP / (TP + FN)`, `f1` is their harmonic mean, and `exact_match` requires set equality. The summary sums TP/FP/FN across scenarios before dividing (micro), never averages per-scenario ratios. Empty-against-empty scores 1; a non-empty gold with an empty prediction scores 0. `pathDepthCorrect` is reported per scenario together with the per-step `expanded`/`kept`/`dropped`/`truncated` diagnostics, and `traversalCompleted` requires both a completed stop reason and an untruncated run.

### Limits

- The dataset is source-derived and awaiting a human spot check. It measures traversal and set correctness, not answer quality.
- The chains are not routed through the agent, the citation guard or the answer composer. They do not yet produce a user-facing verdict or explanation.
- The class template has no positive dataset row; its correctness rests on unit tests and the empty-closure argument.
- `total` is null whenever any step truncated. The measured run did not truncate, so the reported totals are complete for these scenarios only.
