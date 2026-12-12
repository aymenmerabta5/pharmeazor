# Versions

One row per layer of the PHARMEAZOR pipeline. A version belongs to the artifact
it names; never edit a generated version by hand, refresh it with the command in
the last column. Recorded 2026-12-10 from the live databases and the pinned
artifacts; the clean-corpus row was refreshed 2026-12-11, the document version
comparison was added 2026-12-11, and the interaction and live graph rows were
refreshed 2026-12-12.

| Layer                               | Identity                                                                                                                                                                                                                                                                                                                                                                                                                      | Status   | Refresh                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| Source collection                   | 8 registered sources; 454 verified document rows; collected 2026-11-20/21; registry synced 2026-12-09 (levels 1, 3, 4; level 2 reserved)                                                                                                                                                                                                                                                                                      | ok       | `cd tooling/collection-lab && python main.py collect-all && python main.py report`                            |
| Source registry                     | `config.yaml` is canonical; `sources.csv` is its derived cache; `check-authority` reports 0 mismatches                                                                                                                                                                                                                                                                                                                        | ok       | `python main.py check-authority` / `sync-registry`                                                            |
| Clean corpus                        | `tooling/cleaning-lab/output/manifest.jsonl`, 559 rows (528 clean documents, 28 duplicates, 3 structured references), regenerated 2026-12-11 against the 2026-12-09 source registry (`PHARMNET_CATALOG` authority 4); the context stage `output/context/embed-input.jsonl` is present (SHA-256 `4d7f61db…`) and produced the V1 embedding artifact. The database re-import/ingest and graph rebuild are pending owner actions | ok       | `cd tooling/cleaning-lab && python run.py`                                                                    |
| Embedding model                     | `BAAI/bge-m3` revision `5617a9f61b028005a4858fdac845db406aefb181`, 1024 dimensions; embedded server-side, never by the client                                                                                                                                                                                                                                                                                                 | ok       | served by the local TEI container (`127.0.0.1:8081`)                                                          |
| Embedding artifact (selected index) | `tooling/embedding-lab/output/embeddings`: 7,245 rows, 1024 dimensions, created 2026-11-21; chunks SHA-256 `6fe776b9…`; input SHA-256 `4d7f61db…`; matches `pharmeazor` row for row (7,245 chunk ids, 7,245 vectors)                                                                                                                                                                                                          | ok       | `cd tooling/embedding-lab && python run.py embed`                                                             |
| Retrieval index `pharmeazor`        | 528 documents, 7,245 chunks, 7,245 `halfvec(1024)` vectors, 1,596,326 BM25 postings, 9,584 products, 2,113 aliases, 5 sources; `embedding_revision` `5617a9f6…`; HNSW index over the dense arm; **application index**. **Stale authority until re-import**: built before the 2026-12-11 corpus regeneration (`PHARMNET_CATALOG` rank 2, now 4)                                                                                | ok       | `bun run db:verify`; `bun run retrieval:ingest:vectors`                                                       |
| Retrieval index `pharmeazor_v2`     | 528 documents, 20,332 chunks, 20,332 `halfvec(1024)` vectors, 1,851,252 BM25 postings, 5 sources; `embedding_revision` NULL; no alias rows; **measurement only, never served**                                                                                                                                                                                                                                                | measured | `bun run retrieval:report:v2`; see `packages/benchmark/data/v2/experiments/chunk-identity-v2/README.md`       |
| Name resolution eval                | 51 cases; verdict 100%, top-1 100%, top-3 recall 96.1%, precision 99.3%, exact set 100%, 0 silent, 0 false; `tooling/rules/eval/names/results/names-2026-12-10.json`                                                                                                                                                                                                                                                          | ok       | `bun run names:verify && bun run names:measure -- --assert`                                                   |
| Reasoning chains                    | 7 chain scenarios; gold sets equal the independent closure against `d13453fd…`                                                                                                                                                                                                                                                                                                                                                | ok       | `bun run reasoning:chains:verify`                                                                             |
| Interaction table                   | ANSM Thesaurus, September 2023 edition; parsed from the three official ANSM PDFs (referential SHA-256 `0db64c85…`, parser `thesaurus-parser-v1`); 1,697 pairs, 2,086 class memberships, 18 medicines matched; 2 entries skipped for an unreadable level; stored in the application database `pharmeazor` on 2026-12-10 and re-imported 2026-12-12 after `retrieval:ensure-schema` recreated the table                         | ok       | `python tooling/cleaning-lab/thesaurus.py … && bun run retrieval:import-interactions`                         |
| Graph artifact                      | build `ea87ae0091f2b43683b493c47c1259e752814fd3bcafd41458a9122b46aa5b70`; 3,156 nodes, 12,676 edges; schema `kg-v1`; verified 2026-12-12 (`ok=true`, 0 lifecycle violations, `RouteOfAdministration` 0). The fetched eval pin `d13453fd…` (3,187 nodes / 14,869 edges, SHA-256 `42a2dd6b9a44…`) is a different build and is recorded under Reasoning scenarios.                                                               | ok       | `bun run retrieval:graph:build && bun run retrieval:graph:apply -- --apply && bun run retrieval:graph:verify` |
| Graph answer provenance             | the published build id is read from the matched entities, carried through retrieval diagnostics, the retrieval wire, and agent evidence, and rendered in the web and mobile source panel; a graph arm that matched nothing reports no build id instead of a guess                                                                                                                                                             | ok       | `bun run typecheck`; `bun run test`                                                                           |
| Graph fetch                         | `bun run retrieval:fetch:graph` validates the SHA-256 and build id against `tooling/rules/eval/reasoning-scenarios/manifest.json` before replacing the file, then derives the sibling `manifest.json` from the validated artifact                                                                                                                                                                                             | ok       | `bun run retrieval:fetch:graph -- --validate-only`                                                            |
| Reasoning scenarios                 | protocol `reasoning-scenarios-v2`; artifact pin `d13453fd…`; verifier PASS (48 facts, 486 properties, 0 failures); score 12/12 scenarios, 13/13 labels (`results/score-2026-12-09.json`)                                                                                                                                                                                                                                      | ok       | `bun run reasoning:scenarios:verify && bun run reasoning:scenarios:score`                                     |
| Benchmark dataset                   | 50 questions; dataset hash `df9415f80bf72d60eeb329aeb65f29ece4e8001383fa1ea97add3435ba998b56`; annotations hash `cbc89482bee03ac1fb58f9ca4504f56d7098f19e539b0ee360c5cb0d4f91a12a`                                                                                                                                                                                                                                            | ok       | `bun run --cwd packages/benchmark benchmark dataset validate`                                                 |
| Application                         | git `main`; see `git log -1` for the current commit                                                                                                                                                                                                                                                                                                                                                                           | ok       | `git pull`                                                                                                    |

## Index selection

`pharmeazor` is the application index, not `pharmeazor_v2`. On the committed
50-question evidence-gold benchmark the selected V1-model arm measures 62.67%
evidence@10 and 82.33% candidate@50. The fully indexed V2-model arm measures
43.00% and 65.33%, so it is measured and retained for comparison but not served.
The controlled comparison is in `docs/benchmark.md`: with notes held constant,
the section-aware chunker gains 8.67 pp evidence@10 (V2-det 51.33% vs V1-det
42.67%); replacing V1's model notes with the deterministic note on the same
chunks costs 20.00 pp. The regression is the contextualization note profile, not
the chunker.

## Document version surfaces

`retrieval_document_versions` archives the outgoing row whenever a document's
content changes, keyed by `(artifact_id, content_sha256)`. The authenticated
versions route returns the live document plus at most 20 archived snapshots,
newest first, each with its stored `contentMarkdown`, dates and hash chain.

The web and mobile source panels render two reads over that response:

- a before/after line diff of one archived snapshot against the live document;
- a side-by-side comparison of any two snapshots, including the live document,
  showing the stored Markdown of each side and the measured added/removed line
  counts.

As-of reconstruction is not implemented. The archive records supersession time
but no validity interval, so "what the corpus served on date X" cannot be
derived without guessing; the panel shows stored snapshots instead. The pure
comparison model is tested in `apps/web/tests/agent-document-versions.test.ts`
and `apps/mobile/tests/agent-document-viewer.test.ts`; neither app has a
committed multi-version notice, so the live panel still shows the empty history
until a changed document is re-imported.

## Known gaps

1. **Chunk identity.** The application index is built from the 2026-11-21
   embedding artifact, which uses chunk-identity v1: the current chunker is v2,
   so `retrieval:ingest:vectors` rejects the mismatch (`No precomputed vector for
   chunk …`) and the artifact was ingested as the chunk source instead. Re-embed
   with the current chunker before claiming a v2 index; the v1/v2 comparison is
   in `docs/benchmark.md`.
2. **The V2-model note profile is not shippable.** `chunk-identity-v2` is fully
   embedded and indexed, but its model notes are shorter and monolingual, and
   the arm loses 19.67 pp evidence@10 against the selected V1-model arm. Fix the
   note profile and re-measure before promoting V2; do not serve
   `pharmeazor_v2`, and do not re-embed the 20,332 chunks until the note change
   is decided.
3. **The V2 index does not record its embedding revision.** `pharmeazor_v2`
   stores `embedding_revision = NULL` and has no alias rows, so it cannot be
   reproduced from the artifact alone and brand expansion is unavailable there.
   It is a measurement index; a future rebuild must record the revision and
   import aliases before any promotion.

## Owner actions

1. Re-import the regenerated clean corpus into the application database
   (`retrieval:import:documents` or `retrieval:ingest`) so `retrieval_documents`,
   chunks and the graph input carry `PHARMNET_CATALOG` authority 4, then rebuild
   and re-apply the registry graph (`retrieval:graph:build`,
   `retrieval:graph:apply -- --apply`, `retrieval:graph:verify`). Needs
   PostgreSQL and Neo4j.
2. Carry a collection document id for the shared nomenclature workbook into
   `source_document_ids` for `MED028__SRC_SANTE_MSP__NOMENCLATURE`: a one-line
   cleaning-pipeline change, because the ids (`MED001__SRC_SANTE_MSP__DOC001`
   and siblings) already exist in the collection metadata - no re-collection.

## Document history policy

`retrieval_document_versions` archives a live document row whenever its stored
content changes, and tombstones it when `--prune` deletes it; versions are keyed
by `(artifact_id, content_sha256)`. Metadata-only maintenance writes - the
extraction-provenance backfill (`retrieval:backfill-provenance`) - are
deliberately not versioned and do not bump `updated_at`: that metadata is
derived from the extraction report and can be regenerated, so it is not treated
as document content.
