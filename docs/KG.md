# Knowledge graph (`kg-v1`)

Neo4j holds a **derived projection** of the Postgres register and the indexed
documents. Postgres remains the source of truth: every node and edge in the
graph is reproducible from a register row, a document row, or a source-registry
row. Deleting the graph loses no fact; the arm is skipped while it is absent,
and the next build restores the same nodes and edges.

This document is normative. The contract it describes is implemented in
`packages/modules/src/retrieval/kg/graph/`, written by
`packages/api/src/workers/retrieval/{build,apply,verify}-registry-graph.ts`, and
read by `packages/api/src/adapters/retrieval/graph*.ts`. If the code and this
document disagree, the code is wrong or the document must change in the same
pull request.

## Why a graph at all

The hybrid arms (dense + BM25) fail on two query shapes:

- **A brand the corpus never spells out.** The RCP says `PARACETAMOL`; the user
  types `DOLKO`. Lexical search misses, and dense search returns the nearest
  passage, not the right dossier.
- **A structured constraint.** "Which registered products contain
  pseudoephedrine?" is a traversal, not a similarity question.

The graph answers both by resolving a query term to a **dossier id** and handing
that id to the retrieval arms as a filter. It is not a second retrieval
pipeline and it does not generate text.

## Invariants

1. **Derived, never authored (registry projection).** No human writes a
   registry node by hand and no model proposes one. `buildRegistryGraph` is pure:
   same input, same output. The approval-gated candidate path is a separate
   producer that does import model-extracted entities; see
   [Candidate mentions](#candidate-mentions-approval-gated-separate-path).
2. **Published gate.** Every node and edge carries
   `publicationState = "published"`, `reviewState = "approved"`,
   `observationState = "promoted"`. The Cypher predicate enforces it and
   `isPublishedGraphRecord` re-checks every row in TypeScript.
3. **Canonical identity.** A node id is a prefix plus a normalized key. Two
   runs that see the same fact produce the same id, so `MERGE` cannot create a
   duplicate.
4. **No fabricated properties.** A property the register does not carry is
   omitted, not guessed. `RouteOfAdministration` exists in the schema and stays
   empty until the register carries a route.
5. **Read-only at query time.** Retrieval never writes to Neo4j.
6. **Fail open to hybrid.** Any graph error degrades to the hybrid result and
   is recorded as `diagnostics.graph = "failed"`. A graph outage must never
   fail a retrieval request.

## Nodes

Nine labels. `MedicineGroup` is the only one that is not a register concept: it
is the corpus dossier (`MED001`..`MED040`) and it is the join key to
`retrieval_chunks.medicine_ids`.

| Label                   | Id prefix    | Required properties                                               | Source                           |
| ----------------------- | ------------ | ----------------------------------------------------------------- | -------------------------------- |
| `MedicineGroup`         | `med:`       | `medicineId`, `medicineIds`                                       | `name_map.csv`                   |
| `MedicinalProduct`      | `product:`   | `productKey`, `registrationNumber`, `brand`, `registrationStatus` | `retrieval_products`             |
| `Substance`             | `substance:` | `dci`, `dciNorm`                                                  | product `dci`                    |
| `Organization`          | `org:`       | `name`, `nameNorm`                                                | product `holder`                 |
| `TherapeuticClass`      | `class:`     | `code`                                                            | medicine-map ATC                 |
| `DoseForm`              | `form:`      | `key`                                                             | product `form`                   |
| `RouteOfAdministration` | `route:`     | `key`                                                             | product `route` (currently null) |
| `Document`              | `doc:`       | `documentId`, `title`, `sourceIds`                                | `retrieval_documents`            |
| `Source`                | `source:`    | `sourceId`, `name`, `authorityLevel`                              | `config.yaml` → `sources.csv`    |

Every node also carries `candidateClusterId` (equal to the id), `label`,
`aliases`, the three lifecycle fields, `reviewMethod = "source_registry"`,
`publicationMethod = "registry_build"`, `schemaVersion = "kg-v1"`, and the
`:GraphEntity` label the reader matches. `buildId` and `updatedAt` are
reserved and set by the writer, not the builder; identity is
`candidateClusterId`, not an `id` property.

`aliases` is what makes term matching work: a product node lists its brand, its
folded brand, its registration number and its DCI; a substance node lists its
folded DCI; a medicine group lists its id and label. Aliases are deduplicated
and trimmed; an empty alias is dropped.

### `medicineIds` is the bridge

`MedicineGroup`, `MedicinalProduct`, `Substance`, `TherapeuticClass` and
`Document` nodes carry dossier ids (`medicineIds`); products and documents also
carry `sourceIds`. The dossier array is the only thing the structural bridge
needs: the graph resolves a term to one or more dossier ids, and Postgres turns
dossier ids into ranked chunks.

`medicineIds` is **not** a substance. `MED001` is a corpus dossier that happens
to be labelled `paracétamol`; `ACTIFED`
(triprolidine/pseudoephedrine/paracetamol) also sits under `MED001`. Never
derive a substance claim from a dossier id.

## Edges

Nine types. Each has a fixed endpoint pair, validated at build time.

| Type                   | From               | To                              | Fact                                   |
| ---------------------- | ------------------ | ------------------------------- | -------------------------------------- |
| `HAS_PRODUCT`          | `MedicineGroup`    | `MedicinalProduct`              | dossier contains this register product |
| `CONTAINS_SUBSTANCE`   | `MedicinalProduct` | `Substance`                     | product contains this active substance |
| `HAS_DOSE_FORM`        | `MedicinalProduct` | `DoseForm`                      | pharmaceutical form                    |
| `HAS_ROUTE`            | `MedicinalProduct` | `RouteOfAdministration`         | route, when stated                     |
| `CLASSIFIED_AS`        | `MedicinalProduct` | `TherapeuticClass`              | ATC / therapeutic class                |
| `AUTHORIZATION_HOLDER` | `MedicinalProduct` | `Organization`                  | marketing-authorization holder         |
| `REGISTERED_IN`        | `MedicinalProduct` | `Source`                        | source register that lists the product |
| `PUBLISHED_BY`         | `Document`         | `Source`                        | document publisher                     |
| `MENTIONS`             | `Document`         | `MedicinalProduct`, `Substance` | document mentions the entity           |

Every edge of the registry projection carries the three lifecycle fields plus
`reviewMethod`, `publicationMethod` and `schemaVersion`, so a traversal can gate
on the edge itself and not only on its endpoints. Candidate-path edges
(`HAS_EVIDENCE`, structural relationships and published `MENTIONS`) carry the
lifecycle fields and `schemaVersion` but not the two method properties; gate on
the lifecycle triple there.

`MENTIONS` is declared for the extracted-mention producer. The registry build
emits none: a register row says a product exists, not which document mentions
it. Do not infer a mention from co-membership in a dossier. A publication stage
derives `MENTIONS` only from a published `:Evidence` text span and its
`FROM_DOCUMENT` link, and only for `MedicinalProduct` or `Substance`
endpoints; it creates no mention without that evidence.

### Combination products

`name_map.csv` repeats the medicine-level ATC code on every brand row. A
combination such as `ACTIFED` therefore appears under `N02BE01` even though its
substances are not paracetamol. The builder assigns `CLASSIFIED_AS` only when
the product is **not** a combination _and_ its DCI matches the medicine DCI.
Combination products keep `CONTAINS_SUBSTANCE` edges and lose the class edge.
This is a deliberate under-claim: a missing class edge costs a traversal, a
wrong class edge puts a false statement in front of a pharmacist.

## Build, apply, verify

```bash
bun run retrieval:graph:build            # write tooling/cleaning-lab/output/registry-graph/
bun run retrieval:graph:build -- --dry-run
bun run retrieval:graph:apply            # verify checksum, print the plan, write nothing
bun run retrieval:graph:apply -- --apply # write to Neo4j
bun run retrieval:graph:verify           # read-only comparison of Neo4j against the artifact
```

`build` reads `retrieval_products` (in scope by default, `--all-products` to
widen), `retrieval_documents`, `tooling/collection-lab/data/metadata/name_map.csv`
and the derived `sources.csv` cache (canonical `config.yaml`). It validates
every node and edge, computes a `buildId` over
the canonical JSON, and writes `registry-graph.json` plus `manifest.json` with
the artifact SHA-256.

`apply` refuses to run if the checksum, `buildId` or `schemaVersion` does not
match, or if validation fails. It also ensures the
`GraphEntity.candidateClusterId` uniqueness constraint the reader depends on.
It writes with `MERGE` on the canonical id (or on
the natural key for `Source` and `Document`, which another producer also
creates), sets the label and properties, then removes the previous build's edges
and any node they leave isolated. A node another producer still points at is
kept: deleting it would destroy that producer's edges, and the next build
promotes it again.

`Source` and `Document` are the two labels the candidate importer also writes.
It creates `:Source {sourceId}` and `:Document {documentId}` and puts a
uniqueness constraint on both, so the registry writer merges on that natural key
and **promotes** the existing node to `:GraphEntity` instead of creating a
second one. A clean document is split into parts (`smpc`, `notice`, ...) that
share one `documentId`; the builder collapses them into one node and keeps the
part ids in `artifactIds`.

`verify` compares per-label and per-edge counts against the artifact, checks the
lifecycle gate on every node, counts products without a substance edge, and
counts nodes that carry dossier ids. A mismatch exits non-zero. Nothing is
repaired.

The current pinned 2026-12-09 artifact produces 40 `MedicineGroup`, 2,101
`MedicinalProduct`, 210 `Substance`, 341 `Organization`, 30 `TherapeuticClass`,
51 `DoseForm`, 406 `Document` and 8 `Source` nodes, plus 2,367 `HAS_PRODUCT`,
2,706 `CONTAINS_SUBSTANCE`, 2,101 `HAS_DOSE_FORM`, 992 `CLASSIFIED_AS`, 2,101
`AUTHORIZATION_HOLDER`, 4,196 `REGISTERED_IN` and 406 `PUBLISHED_BY` edges.
`HAS_ROUTE` and `MENTIONS` are zero in the registry projection. The 2026-12-05
evidence publication added 3,344 published `MENTIONS` edges on the
earlier build; it is historical, and the current projection carries none until
a candidate is approved for import. These numbers are reported by the build and
worker, not hardcoded in code - read `manifest.json` rather than trusting this
paragraph. `retrieval:import:documents` writes document metadata only; it does
not chunk or embed, and it does not fabricate `MENTIONS`.

## Retrieval integration

The graph arm is the third RRF list. It runs two bridges over one
`readPublishedGraph` call:

**1. Exact-quote bridge.** `HAS_EVIDENCE` → `:Evidence {kind: "text_span"}` with
`artifactId` and `quote`. The bridge joins on `artifactId` plus the exact quote
contained in raw `retrieval_chunks.content`. `legacyChunkId` is diagnostic only;
the same id can describe different text in the graph and hybrid profiles, so it
is never a lookup key.

**2. Structural bridge.** Graph anchors carry `medicineIds`; the bridge selects
`retrieval_chunks` whose `medicine_ids` overlap. The anchor resolves the
dossier and the query terms order the passages inside it: a chunk matching more
distinct terms in `retrieval_chunk_terms` comes first, `authority_level ASC,
ordinal ASC, chunk_id ASC` breaks ties, and the list is capped. The cap is
split evenly across the resolved dossiers, with the remainder going to the
highest-ranked anchors, so one large dossier cannot starve the others; a chunk
that belongs to several dossiers is returned once at its best rank. A chunk
that matches no term still appears after the matching ones, because an unknown
brand must still reach its dossier. A chunk reachable from several anchors
takes the strongest anchor score. This is what makes a registry-only graph
useful: a brand the corpus never spells out still reaches the right dossier,
without inventing evidence that does not exist.

Seeds are matched on folded labels and aliases. The match is a substring test,
not a scored lexical search, so the graph drops terms that cannot name an
entity: measurements (`1000`), function words (`de`, `pour`, `une`), and generic
section words (`traitement`, `posologie`, `indication`). Without that filter
`de` matches `acide`, `codéine` and `hydrochlorothiazide`, and `mal` matches
`MALEATE`, pulling unrelated dossiers into the arm. The lexical arm keeps those
terms because BM25 discounts them by IDF. The ontology has no indication edge,
so an indication-only query such as `traitement de l'hypertension` produces no
anchors; the class is reachable as `antihypertenseur`.

Both bridges apply every `RetrievalFilter`, the active embedding model, and
`injection_risk = false` inside SQL before ranking. Candidates merge by chunk id
at the strongest score and are capped at `RETRIEVAL_GRAPH_CANDIDATE_LIMIT`
(default 30). A one-hop neighbour scores half the strongest seed.

### Default

The arm is **on by default only when Neo4j is fully configured** (URL, user and password):

| `RETRIEVAL_GRAPH_ENABLED` | `NEO4J_HTTP_URL` + `NEO4J_USER` + `NEO4J_PASSWORD` present, real, http(s) | Result                                       |
| ------------------------- | ------------------------------------------------------------------------- | -------------------------------------------- |
| unset                     | yes                                                                       | enabled                                      |
| unset                     | no / placeholder / partial                                                | disabled (no throw)                          |
| `true`                    | any                                                                       | enabled, and missing credentials fail closed |
| `false`                   | any                                                                       | disabled                                     |

A placeholder such as `REPLACE_WITH_...` in a fresh `.env.local` must not take
retrieval down, so the default only turns on when all three Neo4j variables are
present and real. An explicit `true`
validates every Neo4j variable and fails loudly; that is the mode to use in a
deployment that must not silently lose the arm.

Returned chunks expose `scores.graph` and `scores.graphRank`; diagnostics expose
`graph` (`applied`, `disabled`, `failed`), `graphCandidates`, and `graphBuildId`.
The build id is read from the matched `GraphEntity` nodes and is null when no
published entity matched or two builds are visible; the retrieval wire and agent
evidence carry it to the source panel.

### What the graph must not do

- No community detection, no GraphRAG projections, no LLM-written Cypher. The
  query templates are fixed and parameterized.
- No graph-only answers. The graph contributes candidates; the hybrid arms and
  the reranker still decide.
- No clinical co-occurrence edges. `MENTIONS` describes a document, not a
  medical claim.
- No writes at request time, no writes from the agent, no writes from a
  retrieval tool.

## Candidate mentions (approval-gated, separate path)

Model-extracted entity mentions remain a different producer with a different
gate. `bun run retrieval:graph:import` is read-only unless `--plan` or `--apply`
is given with a recorded `status: "approved"` artifact whose identity, ontology
version, taxonomy versions and input checksums match the exact artifacts.
Without it the importer reports `blocked_missing_approval` and publishes
nothing. The broader ontology and all candidate taxonomies remain unapproved.
The 2026-12-05 owner-recorded approval of a reviewed subset is historical: it
is marked `superseded` and does not authorize an import. Do not fabricate an
approval and do not treat an example template as one.

The importer writes candidate evidence with a complete but unpublished
lifecycle (`unpublished/pending/quarantined`) and `schemaVersion = kg-v1` on
every `:Evidence` node and `HAS_EVIDENCE` edge. Publication is a second,
explicit step:

```bash
bun run retrieval:graph:publish -- --run-id gimp_... --approval approval.json
bun run retrieval:graph:publish -- --run-id gimp_... --approval approval.json --apply
```

The publisher requires the approval hash recorded on the import run and then
writes `published/approved/promoted` on the run's entities, structural
relationships, evidence nodes and attachment edges. It refuses a missing,
changed or incomplete approval.

The reviewed subset was recorded on 2026-12-05 in
`tooling/rules/approvals/graph-population/approval.json`
(`reviewReference: owner-approval-2026-12-05`). It covers the registry-adjacent
groups `product`, `organization`, `dose_form`, `route` and
`therapeutic_class`, with five product metadata relationship kinds, and never
clinical, excipient or food/beverage groups. The file is now marked
`superseded`: all four recorded input checksums no longer match the current
link/relationship artifacts, and it carries no owner signature or independent
review record. A new approval must be recorded after a real review of the exact
current artifacts.

The 2026-12-05 publication promoted that run: 1,746 entity nodes,
5,294 relationships, 23,444 `Evidence` nodes, 38,032 `HAS_EVIDENCE` edges and
3,344 `MENTIONS` edges carried the published lifecycle. These counts are
historical and unverified in this checkout: they are recorded in the reasoning
scenario manifest, but Neo4j is not running and no replayable import/publish
report is committed, so they cannot be replayed. That publication
ran on the earlier build. The current pinned registry projection carries no
`Evidence`, `HAS_EVIDENCE` or `MENTIONS` records because no extracted candidate
has been approved for import against it; the absence is not a negative fact. The
`MENTIONS` edges above were derived only from published text-span evidence and
its document link.

### Candidate ontology (`0.1`)

The candidate path stamps `ontologyVersion = "0.1"` on every entity and
relationship plan, and the approval gate requires that exact value. Version
`0.1` is not the archived `archive/GRAPH_ONTOLOGY.md` proposal, which is
non-normative. Its live vocabulary is the one declared in
`packages/modules/src/retrieval/kg/population/graph-population.ts`:

- node labels: `MedicinalProduct`, `Substance`, `Organization`,
  `ClinicalConcept`, `PopulationGroup`, `DoseForm`, `RouteOfAdministration`,
  `TherapeuticClass`;
- relationship types: `HAS_DOSE_FORM`, `HAS_ROUTE`, `CLASSIFIED_AS`,
  `AUTHORIZES`, `AUTHORIZATION_HOLDER`, `ISSUED_BY`, `MANUFACTURER_OF`,
  `PUBLISHED_BY`, `HAS_PACKAGE`, `HAS_TERM`, `DUPLICATE_OF`.

A run may use only a subset. An approval must list its node groups, node labels,
relationship kinds and mappings explicitly, and validation rejects anything
outside those lists. The version is a review identifier, not a production
contract: the three candidate taxonomies are `temporary_review_required`, and
no candidate label is production truth.

Registry facts are not inferences and do not take that gate. Extracted mentions
are inferences and do.

## Coverage and known gaps

- `retrieval_products` has no route column, so `RouteOfAdministration` is empty.
  Backfilling from `bdpm_cis.csv` is the intended source; do not invent a route.
- Only dossier-linked rows reach the structural bridge. Rows without a
  `medicineId` are visible to the register lookup (`lookup_algerian_registry`,
  which stays on Postgres) but not to chunk retrieval.
- `retrieval_documents` has no ATC column, so a document reaches a class only
  through its `medicineIds`.
- Seed matching is a substring test, not a token match: `doliprane` also matches
  `CODOLIPRANE`, so a brand query can anchor a related combination dossier. The
  hybrid arms and the reranker still order the result, and a token-boundary
  matcher is the next precision improvement. Do not widen the seed with
  function words to compensate.
- The graph arm has a measured retrieval result but no dedicated graph gold
  labels. On the committed 50-question set it changes evidence R@10 from 60.67%
  to 64.67% in the control cell and from 62.67% to 64.67% with dedupe on; the
  paired intervals include zero, and only one cluster is genuinely
  graph-supplied. `tooling/cleaning-lab/eval/graph-gold/` remains an empty
  annotation scaffold. See `benchmark.md` and `RETRIEVAL.md` §Graph arm 2x2
  before claiming an improvement.

## Changing the graph

A change to a label, an edge type, a required property or an id builder is a
schema change:

1. Bump `GRAPH_SCHEMA_VERSION` and update this document.
2. Update `graph-schema.ts`, the builder and the validators together.
3. Rebuild the artifact, run `retrieval:graph:verify`, and state the before and
   after counts in the pull request.
4. Re-measure retrieval if the change alters which chunks the bridge can reach.

A change that only adds a property to an existing node is not a schema change,
but it still needs a rebuild and a verify.
