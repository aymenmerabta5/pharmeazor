# Versions

One row per layer of the PHARMEAZOR pipeline. A version belongs to the artifact
it names; never edit a generated version by hand, refresh it with the command in
the last column. Recorded 2026-12-09.

| Layer                      | Identity                                                                                                                                                                                                                          | Status         | Refresh                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------- |
| Source collection          | 8 registered sources; 454 verified document rows; collected 2026-11-20/21; registry synced 2026-12-09 (levels 1, 3, 4; level 2 reserved)                                                                                          | ok             | `cd tooling/collection-lab && python main.py collect-all && python main.py report`                            |
| Source registry            | `config.yaml` is canonical; `sources.csv` is its derived cache; `check-authority` reports 0 mismatches                                                                                                                            | ok             | `python main.py check-authority` / `sync-registry`                                                            |
| Clean corpus               | `tooling/cleaning-lab/output/manifest.jsonl`, 559 rows (528 clean documents, 28 duplicates, 3 structured references); the context stage `output/context/embed-input.jsonl` is present (SHA-256 `4d7f61db…`)                       | partial        | `cd tooling/cleaning-lab && python run.py`                                                                    |
| Embedding artifact         | `BAAI/bge-m3` revision `5617a9f61b028005a4858fdac845db406aefb181`, 1024 dim, 7,245 rows, created 2026-11-21; chunks SHA-256 `6fe776b9…`; input SHA-256 `4d7f61db…`                                                                | **stale**      | `cd tooling/embedding-lab && python run.py embed`                                                             |
| Retrieval index (Postgres) | documents 558, chunks **0**, products 9,584, aliases 2,113                                                                                                                                                                        | **incomplete** | `bun run retrieval:ingest:vectors` after the embedding artifact is regenerated                                |
| Interaction table          | ANSM Thesaurus, September 2023 edition; 1,697 pairs; 2,086 class memberships                                                                                                                                                      | ok             | `python tooling/cleaning-lab/thesaurus.py … && bun run retrieval:import-interactions`                         |
| Graph artifact             | build `d13453fd874c7d…`, SHA-256 `42a2dd6b9a44…`; 3,187 nodes, 14,869 edges; applied to Neo4j and verified (`ok=true`, 0 mismatches); published in R2                                                                             | ok             | `bun run retrieval:graph:build && bun run retrieval:graph:apply -- --apply && bun run retrieval:graph:verify` |
| Graph fetch                | `bun run retrieval:fetch:graph` validates the SHA-256 and build id against `tooling/rules/eval/reasoning-scenarios/manifest.json` before replacing the file, then derives the sibling `manifest.json` from the validated artifact | ok             | `bun run retrieval:fetch:graph -- --validate-only`                                                            |
| Reasoning scenarios        | protocol `reasoning-scenarios-v2`; artifact pin `d13453fd…`; verifier PASS (48 facts, 486 properties, 0 failures); score 12/12 scenarios, 13/13 labels (`results/score-2026-12-09.json`)                                          | ok             | `bun run reasoning:scenarios:verify && bun run reasoning:scenarios:score`                                     |
| Benchmark dataset          | 50 questions; dataset hash `df9415f80bf72d60eeb329aeb65f29ece4e8001383fa1ea97add3435ba998b56`; annotations hash `cbc89482bee03ac1fb58f9ca4504f56d7098f19e539b0ee360c5cb0d4f91a12a`                                                | ok             | `bun run --cwd packages/benchmark benchmark dataset validate`                                                 |
| Application                | git `main`; see `git log -1` for the current commit                                                                                                                                                                               | ok             | `git pull`                                                                                                    |

## Known gaps

1. **Chunk index empty.** `retrieval:ingest:vectors` fails with
   `No precomputed vector for chunk MED001__SRC_ANPP_RCP__DOC002__smpc#other-0#0`:
   the local embedding artifact was produced on 2026-11-21 from the context
   stage now present (`output/context/embed-input.jsonl`, SHA-256 `4d7f61db…`),
   but the current chunker is `chunk-identity-v2`, so it does not match. Regenerate
   the context stage and the embeddings, then ingest. Until then the dense and
   lexical retrieval arms have no rows to search.
2. **Graph build id is not on the answer wire.** The answer UI can show source,
   authority and publication/extraction dates, but not the graph build id
   without adding it to the reasoning or retrieval response contract.
3. **Mobile answer surface is reduced.** It renders the answer text and the
   trace; it has no sources list, while the web surface does.
