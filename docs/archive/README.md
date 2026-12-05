# Archive

Non-normative. Nothing in this directory is a contract, a gate, or an
instruction. These documents are kept for history: they record how the graph
and retrieval design was explored, which proposals were rejected, and what the
measured numbers looked like at the time.

The live contracts are:

- [`../RETRIEVAL.md`](../RETRIEVAL.md) — the hybrid pipeline, models, storage,
  authority precedence, evaluation gates.
- [`../KG.md`](../KG.md) — the `kg-v1` graph: nine nodes, nine edges, canonical
  ids, build/apply/verify, and the two retrieval bridges.
- [`../RAG_BASELINE.md`](../RAG_BASELINE.md) — measured baseline and the
  question shapes that still fail.

Read the code for current behaviour. Present-tense status statements in archived
drafts describe the state when those drafts were written, not the current
repository state. Historical measurements are retained as such; use the live
contracts and committed artifacts linked above for current status.

## What is here

| Document                                 | Why it is archived                                                                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GRAPH_ONTOLOGY.md`                      | 120 KB ontology proposal. The normative vocabulary is the nine labels and nine edges in `KG.md`.                                                                     |
| `GRAPH_SCHEMA.md`                        | 115 KB schema proposal, superseded by `kg-v1`.                                                                                                                       |
| `GRAPH_CHUNKING_PROFILE.md`              | The offline `graph-evidence-v1` text model. Implemented, but not on the runtime path; the contract is `packages/modules/src/retrieval/graph-chunk.ts` and its tests. |
| `GRAPH_ENTITY_EXTRACTION.md`             | Candidate-only entity taxonomy. Still review-gated and unapproved.                                                                                                   |
| `GRAPH_RELATIONSHIP_EXTRACTION.md`       | Candidate-only relationship taxonomy. Still review-gated and unapproved.                                                                                             |
| `GRAPH_ENTITY_LINKING.md`                | Candidate-only linking taxonomy. Still review-gated and unapproved.                                                                                                  |
| `GRAPH_POPULATION.md`                    | The approval gate for extracted candidates. `KG.md` states the gate; this holds the long rationale.                                                                  |
| `GRAPH_POPULATION_APPROVAL.example.json` | Template for an approval artifact. An example is not an approval.                                                                                                    |
| `GRAPH_EVALUATION.md`                    | Offline evaluator and the empty gold scaffold. No scored baseline exists.                                                                                            |
| `RAG_CHUNKER_PHASE1.md`                  | Implementation log for the first chunker. The chunker is the code.                                                                                                   |
| `CONTEXTUAL_RETRIEVAL.md`                | Design note for contextual retrieval, now part of `RETRIEVAL.md`.                                                                                                    |
| `RETRIEVAL_ROADMAP.md`                   | A plan that has been executed or dropped; it is not a backlog.                                                                                                       |

## Why these were archived

Each one is a proposal, an exploration, or a phase log. Keeping them next to the
live contracts made the documentation set look larger and more authoritative
than the system is: a reader could not tell which statement was enforced by a
test and which was an intention. The rule now is that a document stays in
`docs/` only if a gate, a command, or a deployment step depends on it. Anything
else is either code, a test, or archived here.
