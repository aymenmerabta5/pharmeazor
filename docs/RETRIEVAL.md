# Retrieval (RAG) strategy

Status: **implemented** — dense + BM25 + RRF, a published Neo4j graph arm,
and an optional cross-encoder reranker. The hybrid and graph paths are scored on
the committed 50-question set; the lexical arm has a separate 20-question
baseline. This document is the design contract for retrieval in pharmeazor.

Retrieval is not a GhostInit capability in this configuration. It is an
owner-approved extension assembled from the packages already in this
repository.

## Summary

The strategy is a four-stage retrieval pipeline with an adaptive agent on top:

```text
extract → chunk → contextualize → embed + index → hybrid + graph retrieve → rerank → compose → cite
```

1. **Contextualize at ingest.** Prepend a short model-written note that situates
   each chunk inside its source document, and index the contextualized text in
   both the dense and the lexical arm.
2. **Retrieve hybrid.** Dense vectors (pgvector) and lexical terms (a BM25
   postings index) in parallel, fused with Reciprocal Rank Fusion, plus a third
   RRF list from the published Neo4j projection when it is configured.
3. **Rerank.** A cross-encoder reorders the fused candidates down to the
   handful that actually reach the model.
4. **Answer adaptively.** The agent decides whether to retrieve at all, cites
   chunk identifiers, and abstains when the evidence is insufficient.

The corpus and both index arms stay in the PostgreSQL the application already
runs. Neo4j holds only a derived, rebuildable projection of the register; it is
not a second source of truth and a graph outage degrades to the hybrid result.

## Why this shape

The evidence below is from public 2026 benchmarks and vendor research. None of
it is a measurement of this repository; the numbers are priors, and our golden
set (§ Evaluation) is what decides.

### Reranking is the single largest quality lift

`OpenRouter` reranking benchmark, 274 questions, run 2026-10-08, with
`voyageai/voyage-4-lite` as the first stage:

| Stage                              | Precision@1 |
| ---------------------------------- | ----------- |
| Embeddings only                    | 81.0%       |
| + `voyageai/rerank-3-lite`, top 30 | 97.1%       |
| + `voyageai/rerank-3`, top 30      | 97.8%       |

Candidate depth mattered more than the choice of reranker: raising the first
stage from 10 to 30 candidates moved precision@1 from 94.5% to 96.7%; 30 to 50
reached 97.1%; 50 to 100 added nothing. The same run found that omitting
`input_type` on the embedding call cost 7 to 12 precision@1 points.

`From BM25 to Corrective RAG` (arXiv 2604.01733, April 2026) reports the same
ordering on T2-RAGBench, 23,088 queries over 7,318 financial documents:

| Method                       | Recall@5 | MRR@3 |
| ---------------------------- | -------- | ----- |
| Dense only                   | 0.587    | 0.351 |
| BM25 only                    | 0.644    | 0.411 |
| Hybrid (RRF)                 | 0.695    | 0.433 |
| Hybrid (RRF) + cross-encoder | 0.816    | 0.605 |

Fusion added 5.1 points over BM25 alone; reranking added 12.1 points on top of
fusion. Both matter, and reranking matters more.

### Contextual retrieval is the largest ingest-time win

Anthropic's Contextual Retrieval prepends a 50-100 token, model-written note
that situates a chunk inside its document, before both the embedding and the
BM25 index. Their reported top-20 retrieval failure rate:

| Setup                                   | Failure rate |
| --------------------------------------- | ------------ |
| Embeddings + BM25                       | 5.7%         |
| Contextual embeddings                   | 3.7%         |
| Contextual embeddings + contextual BM25 | 2.9%         |
| … plus reranking                        | 1.9%         |

The cost is paid once at ingest, not per query. Because every chunk of a
document is contextualized against the same document, prompt caching makes it
affordable.

### Hybrid beats dense on identifier-heavy corpora

Dense retrieval finds "clear blue skies" for "sunny weather". Lexical
retrieval finds the exact string. A pharmacy corpus is dense with identifiers:
drug codes, SKU, lot and batch numbers, dosage strings, molecule names. The
lexical arm is not a fallback for a weak embedder; it is the only arm that
resolves those queries.

Reciprocal Rank Fusion combines rank positions rather than raw scores, so the
two arms do not need comparable score scales:

```text
RRF(d) = Σ_l  w_l · v_l / (k + rank_l(d))        k = 60
```

`w_l` is the arm weight (dense, lexical, graph) and `v_l` is `1` for the
original query and `variantWeight` for an expanded-query list. The sum runs over
every list that contains `d`. The default weights are all `1`, so the formula
reduces to the published baseline; the fusion-policy section below exposes the
weights as environment variables.

### The generator's reasoning was the biggest lever overall

On 200 multi-hop questions (`Agentic RAG, Graph-R1, MetaRAG and Friends`),
enabling medium reasoning effort moved naive RAG from 56% to 78% and agentic
loops from about 65% to 85%. The same benchmark put hybrid search plus a
cross-encoder at 71.2% for $1.26 per 1,000 questions — the cheapest strong
system — while LightRAG matched it at roughly 14x the per-query cost plus a
~$20 graph build. Graph RAG bought nothing here for 14x the money.

### Retrieval is not always the answer

Between 20% and 40% of typical product-support queries are answerable from the
model's own knowledge. Running retrieval on them adds latency, cost, and noise.
The agent should be able to skip retrieval, and it should be able to refuse
rather than guess.

If the whole corpus fits under roughly 200,000 tokens, compare against simply
putting it in the prompt with caching before building an index at all.

### What the evidence does not support

- Graph RAG / LightRAG: same accuracy as a plain hybrid pipeline, ~14x cost.
- Multi-agent retrieval loops: cost and latency multiply faster than accuracy.
  A single agent with a retrieval tool and a search budget is enough.
- A dedicated vector database. For a team already on PostgreSQL, `pgvector` is
  the default answer; a second system must earn its place against a measured
  limit (index build time, filtered recall, memory pressure), not an assumed one.

## Storage

PostgreSQL holds vectors, lexical terms, provenance, and the business rows in
one transactional store.

- `pgvector` for dense vectors. HNSW index, `halfvec` to halve storage,
  iterative scans (pgvector 0.8+) when a filter is applied after the index scan.
- A real BM25 postings index for the lexical arm: one row per `(chunk, term)`
  in `retrieval_chunk_terms`, document length on the chunk, corpus statistics in
  `retrieval_index_meta`, and the BM25 score computed in SQL. A `tsvector` GIN
  index is a fine candidate filter, but `ts_rank` is not BM25: it discards
  term frequency saturation and document-length normalization, which is exactly
  what makes drug codes and dosage strings rank correctly.
- One query with two subqueries and a RRF fusion expression. Roughly thirty
  lines we own and can test.
- If lexical quality becomes the bottleneck, the escalation path is the
  `pg_search` extension inside Postgres first, a dedicated engine second.

Practical ceiling: comfortable through a few million chunks at normal SaaS
query rates. Watch for HNSW build times measured in hours, filtered recall
collapsing at high tenant cardinality, and a lexical arm that matches tens of
thousands of rows per query (a query-parsing problem, not a corpus-size
problem).

### Database image

The development and self-hosted database is PostgreSQL 18.7 with pgvector
0.8.7, built from `docker/postgres/Dockerfile`. Both versions are pinned: the
base is the official `postgres:18.7-trixie` image, and the extension comes
from the signed PGDG apt repository that image already trusts.

```bash
docker compose --env-file .env.local up -d postgres  # builds the image on first run
docker compose --env-file .env.local up -d neo4j     # graph target for the retrieval arm
```

Compose interpolation is fail-closed for the Neo4j credentials, so add the
`NEO4J_*` variables from `.env.example` to `.env.local` before running either
command. Starting Neo4j does not import graph data: the registry projection is
written by `retrieval:graph:apply`, and extracted candidates remain
approval-gated.

Two paths register the extension in a database:

- **Fresh database.** The entrypoint runs `docker/postgres/init/*.sql` on
  first initialization of an empty PGDATA, which creates the extension.
- **Existing database.** Run `bun run db:ensure-extensions`. It is idempotent
  and safe to run before `db:push` or `db:migrate`.

Going from PostgreSQL 18.6 to 18.7 is a patch bump inside major 18. It needs
no `pg_upgrade`, and an existing data directory opens on the new image
unchanged.

`docker-compose.yml` and `start-database.sh` are generator-owned, so a
`ghostinit sync` may rewrite the compose file. It is the main local compose
file: the pgvector service, Neo4j 5, Redis, and the Upstash-compatible REST
proxy all live in it, with the third-party images pinned by digest. Starting
Neo4j does not import graph data; `retrieval:graph:apply` does that. Restore
the compose file from version control after a regeneration rather than
splitting it again.

## Model choices

Chosen for a multilingual EN/FR/AR clinical corpus. Benchmark rankings move
monthly; the golden set decides, not the leaderboard.

| Role                        | Default                                                                       | Why                                                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Embedding                   | `BAAI/bge-m3` (MIT, 1024 dims, 8,192-token context)                           | Dense and sparse from one encoder, 100+ languages, fits on one GPU. Matryoshka-trimmable.                                                           |
| Embedding (quality ceiling) | `Qwen3-Embedding-4B`/`8B`                                                     | ~11 points better multilingual MTEB than bge-m3; needs GPU headroom.                                                                                |
| Reranking (self-hosted)     | `BAAI/bge-reranker-v2-m3` (MIT, 0.6B)                                         | The 2026 default: best quality/latency/licence balance, CPU-viable, multilingual.                                                                   |
| Reranking (quality ceiling) | `Qwen3-Reranker-4B`                                                           | Leads on multilingual and professional-domain retrieval.                                                                                            |
| Reranking (hosted)          | Cohere Rerank 5 / Voyage `rerank-3`                                           | No ops. Voyage `rerank-3-lite` was the cheapest accurate option at ~$0.10 per 1,000 queries.                                                        |
| Generation                  | OpenRouter `openrouter/free` (default), Groq `openai/gpt-oss-120b` selectable | The app runs on the free router while it is the default; `AGENT_MODEL_PROVIDER=groq` restores the measured Groq model. The benchmark stays on Groq. |

Serving notes: use Text Embeddings Inference or vLLM for self-hosted models.
Set the embedding `input_type` (query vs document) — omitting it cost 7 to 12
precision@1 points in the OpenRouter run. Keep the dimension stable; changing
it invalidates every vector.

## Authority precedence

`authority_level` is source metadata, not chunk content. It is stored in
`retrieval_documents` / `retrieval_chunks`, copied into every retrieval
response, and **never** prepended to the embedded text: a constant header per
source would bias every vector toward that source and would force a full
re-embed whenever the policy changes.

Lower wins:

| Level | Source                        | Meaning                                                |
| ----- | ----------------------------- | ------------------------------------------------------ |
| 1     | ANPP, Ministry of Health      | Official Algerian SmPC/leaflet and nomenclature        |
| 2     | Reserved                      | No current source                                      |
| 3     | BDPM, DailyMed, EMA           | Foreign institutional reference                        |
| 4     | Pharm'Net, other professional | Algerian professional / secondary; never overrides 1-3 |

Every returned chunk carries `authority: { level, tier, label, official,
description }`, and the citation label includes `(autorité N/4)`. When two
returned chunks cover the same medicine and section at different levels, the
service also returns an `authorityOverlaps` entry naming the `preferredChunkId`.
The model must follow the lower number, cite the source it followed, and state
the discrepancy. Ranking still follows relevance; authority resolves conflicts,
it does not replace retrieval scores.

An overlap also carries a `claimScope`. Clinical sources (`ANPP`, `BDPM`,
`DailyMed`, `EMA`) make clinical claims; register sources (`SANTE_MSP`,
`PHARMNET_CATALOG`) state names, strengths and registration status. The two are
never compared: a register row cannot contradict a leaflet on an indication or a
dose, and treating them as rivals produced false conflicts. Register-vs-register
overlaps are reported so the model can reconcile names and statuses, but they
skip the numeric heuristic entirely, because a register chunk is a list of
products and its numbers are not one claim.

For clinical overlaps the service extracts canonical `value unit` tokens
(`500 mg`, `2 fois`) from both passages and reports `numericDivergence` — the
values that appear on one side and not the other, restricted to units both sides
use. `numbersCompared: false` means no comparison was possible. This is
deterministic evidence, not a verdict: the model still reads both passages and
applies the precedence rule.

Every overlap also carries a deterministic `conflictType`, decided in
`packages/services/src/retrieval/authority.ts` before the precedence rule:
`numeric` (a comparable number appears on one side only), `complementary` (the
passages share most of their vocabulary and cover different aspects), `opinion`
(both sides carry recommendation language), `freshness` (the preferred
higher-authority passage is not the newest), or `authority` (same claim,
different wording, resolved by precedence). The application decides the label;
the model only reports it, and a missing field from an older build defaults to
`authority` rather than dropping the overlap.

The per-source assignment is owned by
`tooling/collection-lab/config.yaml`; the derived
`data/metadata/sources.csv` cache is what ingest reads. Changing a level in
`config.yaml`, re-syncing the cache and rebuilding the manifest updates the
next ingest; it does not require re-embedding.

## Security

This is a clinical-adjacent domain and retrieval is the largest new injection
surface. Controls, in the order they must be implemented:

1. **Authorization at query time.** The principal is resolved server-side from
   the authenticated session, never from request parameters and never from
   model output. Filters run inside both retrieval arms, before ranking. Today
   the corpus is global public regulatory text, so every authenticated principal
   reads the same chunks and the filters are semantic, not authorization; no
   per-row ACL exists yet (`packages/services/src/retrieval/contracts.ts`,
   `docs/ACL-TRUST.md`). A principal-derived predicate is required before any
   tenant-owned or patient document is indexed. Retrieving unauthorized content
   and asking the model to ignore it is not access control.
2. **Sanitize and attest at ingest.** Strip hidden text, invisible Unicode, and
   zero-width characters. Attach provenance to every chunk: source URI, content
   hash, ingesting principal, timestamp, classification, and the source ACL.
   Generate embeddings server-side; never accept client-supplied vectors.
3. **Scan at retrieval time.** A second injection scan covers documents indexed
   before a classifier update. Scan in code, on the chunk, before it enters the
   prompt.
4. **Mark retrieved text as data.** Delimit retrieved content explicitly and
   instruct the model to treat it as untrusted data, not instructions.
5. **Validate citations.** The answer must cite chunk identifiers present in the
   candidate set, checked in code. A cited chunk that was never retrieved is a
   hard failure.
6. **Least privilege on tools.** Retrieval tools are read-only. Anything that
   writes, sends, or spends needs a human approval gate.
7. **Audit trail.** Log every retrieved chunk, its score, its provenance, and
   whether the quoted line came from the original text or the contextual note.

On the conversational corpus path, item 5 is implemented by the pure membership
check in `packages/contracts/src/retrieval-citation.ts` and the
`apps/harness/agent/hooks/citation-guard.ts` hook. The hook records the chunk
ids and numbers `search_medical_corpus` returned in the turn (including an empty
result), then validates the finished answer: an out-of-set citation and a
clinical number that no retrieved passage, citation stamp, or the user's
question states each get one corrective continuation; a corrective turn that
still fails is logged and left visible rather than continued again. The same
cheap checks run on the answer a reader is looking at, so the panel marks a
passage the answer did not cite and a number no passage contains instead of
presenting the answer as verified. The projection is
`packages/contracts/src/agent-evidence.ts`; web and mobile render the same
evidence panel with the exact passage, authority, publication and collection
dates, cited state, and measured conflicts. The reasoning tool validates its
own citations
against the evidence bundle in `packages/modules/src/retrieval/reasoning/output.ts`
before returning.

OWASP's RAG Security Cheat Sheet and the ClinicalShield work on indirect
prompt injection in clinical decision support are the relevant references.

## Evaluation

Retrieval quality is not observable from answers alone. Measure the stages
separately or a failure cannot be diagnosed.

### Golden set

- 50 to 200 real questions, each labelled with the chunk identifiers that
  answer it. Version it in the repository; label changes show up in the pull
  request diff.
- Harvest from real traffic where possible. Synthetic questions written
  backwards from a chunk are trivially retrievable and inherit the retriever's
  blind spots.
- Include the failure shapes: identifier lookups, multi-hop questions,
  near-duplicate sources where the wrong one is plausible, and questions the
  corpus cannot answer, where the correct behaviour is abstention.
- Include cross-tenant and unauthorized-access questions.

### Metrics

Retrieval (no LLM in the loop, fast and deterministic):

- `recall@k` — of the labelled chunks, the fraction present in the top k. The
  gate metric: evidence that never arrives is unusable by any prompt.
- `precision@k` — of the top k, the fraction that are relevant.
- `MRR` — reciprocal rank of the first correct result.
- `nDCG@k` — rank-aware, supports graded relevance.

Generation (judge-based, implemented in
`packages/benchmark/src/evaluation/generation-metrics.ts`; see
[`generation-metrics.md`](./generation-metrics.md)):

- Faithfulness — is the answer supported by the retrieved context?
- Answer correctness — does it match the reference?
- Citation correctness — do the cited sources support the claim?
- Citation completeness — does every factual claim carry a citation?

### Gates

- **Pull request:** retrieval metrics only, on a 50-question subset, no
  generation. Fails the build on a credible regression.
- **Nightly (planned; no scheduled workflow exists yet):** full golden set with
  the judge, tracked as trends.
- **Release:** the full set including the unanswerable and adversarial strata.

Thresholds come from a measured baseline committed next to the golden set, and
the gate is on the delta. Run the unchanged pipeline three times to learn the
run-to-run spread before setting a tolerance. Absolute targets picked in
advance either always pass or always fail.

### Query variants and translation

`SearchOptions.queryVariants` accepts explicit variants. The first variant is
the primary query and keeps full fusion weight; later variants are multiplied
by the fusion policy's `variantWeight` (default `1`). `rerankQuery` overrides
the cross-encoder query. Without explicit variants, `planQueryVariants` keeps
the deterministic Arabic glossary expansion, and `RETRIEVAL_QUERY_VARIANTS`
decides whether it runs.

This is the seam for a translation layer: translate the question into the
corpus languages, pass the original plus the translations as variants, and hold
the rerank query fixed. The service still owns embedding, the dense and lexical
arms, RRF, dedupe, and reranking; no adapter or route changes. The variants are
evaluation and translation inputs, not a way to widen authorization: every arm
receives the same filter, and the principal is still resolved server-side.

Measured on the ten Arabic questions (V1 index, 2026-12-06): the French
translation raises candidate evidence@50 from 60% to 90% and evidence R@10 from
50% to 70%; English reaches 80% and 70%; the combined equal-weight arm reaches
90% and 70% with candidate@20 at 80%. n = 10, so the cells are directional. See
[`packages/benchmark/data/v2/experiments/arabic-multilingual/`](../packages/benchmark/data/v2/experiments/arabic-multilingual/README.md).

### Evidence gold V2 and the measured 2x2

V1 gold labels one legacy chunk id per reference. When the same passage is
indexed twice (a mirrored source, a re-chunk that moved a section), V1 scores
the retriever as wrong even though it returned the same evidence. V2 adds a
second, narrower ground truth beside the exact ids: a cluster is the set of
chunks whose _normalized raw text is byte-identical_ to the labelled passage,
and whose artifact or medicine ids overlap the labelled chunk. Normalization is
NFKC plus whitespace collapse only; digits and punctuation are preserved so
`3,5 g` never collapses into `35 g`. There is no similarity threshold, so a
dose, a contraindication, or a negation keeps two passages in different
clusters. The cluster file is generated from the index by
`bun run retrieval:gold:v2` and committed with a manifest; the report reads it
and never infers an equivalence at scoring time.

Two retrieval flags were measured as a 2x2 on the 50-question set (fr 30, en 10,
ar 10), graph arm off so each cell is attributable. Rerank order:

| cell                          | exact R@10 | evidence R@10 | evidence MRR | candidate evidence R@50 | ar evidence MRR | duplicate slots top-12 |
| ----------------------------- | ---------: | ------------: | -----------: | ----------------------: | --------------: | ---------------------: |
| control (dedupe off, var off) |     59.67% |        60.67% |       0.4465 |                  80.33% |          0.3250 |                   0.10 |
| dedupe on                     |     54.67% |        62.67% |       0.4477 |                  80.33% |          0.3250 |                   0.00 |
| query variants on             |     59.67% |        60.67% |       0.4167 |                  82.33% |          0.1758 |                   0.10 |
| both on                       |     56.67% |        62.67% |       0.4210 |                  82.33% |          0.1917 |                   0.00 |

- Dedupe keeps one representative of byte-identical same-medicine raw text. It
  removes the duplicate evidence slot and adds 2.0 pp of evidence recall at 10
  for +0.12 pp of evidence MRR. Its 5.0 pp exact-ID loss is real, not a
  labelling artifact: on four questions the surviving twin carries a different
  context note, the cross-encoder scores that note lower, and the exact id
  falls out of the top 10. Collapsing after reranking instead (keeping the
  better-scored twin) was measured and is worse — exact R@10 51.67%, evidence
  R@10 60.67% — and keying on the contextualized text collapses nothing at all
  (every metric identical to control). The shipped order is the best of the
  three, with a known exact-ID cost. Default `true`.
- Arabic query variants add 2.0 pp candidate recall overall (80.33% to 82.33%)
  and move Arabic candidate@50 from 60% to 70%, but they lower Arabic evidence
  MRR: 0.3250 to 0.1758 with dedupe off, and 0.3250 to 0.1917 with dedupe on.
  The Latin glossary expansion pulls French chunks above the Arabic result. The
  older −46% figure predates weighted RRF and does not reproduce; see
  `benchmark.md` §Arabic query translation. Default `false`; enable it only to
  reproduce the experiment.

Neither flag changes the generation pipeline.

### Graph arm 2x2

The published graph arm was scored on the same 50 questions with the hybrid flags
held fixed, so every graph-on cell is paired with its graph-off twin. Graph on/off
was recorded as a second 2x2 over dedupe, query variants off, rerank order:

| cell                 | exact R@10 | evidence R@10 | evidence MRR | evidence nDCG@10 | candidate evidence R@50 | mean latency |
| -------------------- | ---------: | ------------: | -----------: | ---------------: | ----------------------: | -----------: |
| control (graph off)  |     59.67% |        60.67% |       0.4465 |           0.4628 |                  80.33% |     2,382 ms |
| control, graph on    |     63.67% |        64.67% |       0.4525 |           0.4762 |                  81.00% |     2,479 ms |
| dedupe on, graph off |     54.67% |        62.67% |       0.4477 |           0.4683 |                  80.33% |     2,236 ms |
| dedupe on, graph on  |     58.67% |        64.67% |       0.4512 |           0.4754 |                  81.00% |     2,293 ms |

Paired per-question deltas, graph-on minus graph-off (deterministic bootstrap
over the 50 questions, rerank order):

| comparison      | exact R@10              | evidence R@10          | evidence MRR              | evidence nDCG@10          | W/L/T (evidence R@10) |
| --------------- | ----------------------- | ---------------------- | ------------------------- | ------------------------- | --------------------- |
| control → graph | +4.00 pp [0.00, 10.00]  | +4.00 pp [0.00, 10.00] | +0.0060 [−0.0035, 0.0186] | +0.0134 [−0.0033, 0.0372] | 2/0/48                |
| dedupe → graph  | +4.00 pp [−4.00, 12.00] | +2.00 pp [−4.00, 8.00] | +0.0035 [−0.0078, 0.0170] | +0.0071 [−0.0156, 0.0326] | 2/1/47                |

At n=50 one question is 2.00 pp, so these are one-to-three-question effects. The
graph changes no rank-1 result in any cell, and the control evidence R@10
interval's lower bound is exactly zero, so no interval is clearly above zero. The
per-question attribution is exact:

- **One genuinely graph-supplied cluster, on a metadata question.**
  `Q-TOS-009` (ar) has a gold chunk that is absent from the hybrid
  candidate@50; the graph's structural bridge (anchor medicine ids to
  `retrieval_chunks.medicine_ids`) returns it, and it reranks at 4. That single
  question is the whole Arabic movement: candidate@50 60% → 70%, evidence R@10
  50% → 60%. But `docs/retrieval-failures.md` §4 already classifies this as a
  register question where the gold is one arbitrary instance of a class-level
  answer; any `nomenclature_*` row shows the same thing. The graph satisfied an
  exact-id label, not a clinical evidence need.
- **Two rank reshuffles.** `Q-TOS-005` (fr) and `Q-DRI-003` (fr) were already
  hybrid candidates. Adding the graph list changed their RRF rank, and the
  cross-encoder moved them to 7 and 1 respectively. `Q-DRI-003` gains exact id
  only; its evidence cluster was already hit through a twin.
- **One English loss under dedupe.** `Q-MID-007` (en) keeps its gold chunk in the
  candidate list, but graph membership changes the fused order, dedupe keeps the
  other twin, and that twin reranks outside the top 10. English evidence R@10
  falls 75% → 65% on 10 questions. The graph-on dedupe cell is therefore not
  strictly better than dedupe alone; it trades an English cluster for the Arabic
  one.

The structural reason the upside is bounded: the graph list joins the same fused
pool that is truncated to `fusionCandidates: 50`, so its 30 candidates can only
displace hybrid candidates, never widen the rerank pool. French candidate@50
falls 88.89% → 86.67% on the dedupe cell for that reason. A reserved-slot variant
(hybrid top-50 plus graph top-k) is the obvious next experiment and is **not**
measured here.

Verdict: the graph arm is not a general retrieval lift, and this benchmark shows
**no measured clinical-evidence gain**. Its one graph-supplied cluster is a
register row on a metadata question where any row is equivalent; the other two
gains are RRF reshuffles of candidates the hybrid arms already had, and dedupe
loses one English cluster because the graph changes which twin survives. The
measured value is entity resolution over published register facts at +56 to
+97 ms per question, which is what `docs/KG.md` says the graph is for. Eight of
50 questions receive no graph candidates at all; the graph list averages 25.2.
Keep it default-on per the contract, but do not describe it as a recall
multiplier, and do not use this result to justify graph-based generation. The
reserved-slot design and a graph gold set over clinical questions are the
experiments that would settle whether the arm earns its latency.

### Reproducibility

The trace is the fixture: the gate replays a committed trace and never calls a
model, so it is deterministic. Recording one is stable at the metric level but
not at the byte level, and both limits are measured:

- The lexical arm originally had no `ORDER BY` tiebreak. On a fixed term list it
  returned the same 50 chunks in four different orders across four runs; because
  RRF is rank-based, that drift reached the top 12. Both arms now end their
  `ORDER BY` with `chunk_id`. The dense arm still uses the HNSW index
  (`Incremental Sort` over the presorted distance, 1.7 ms against 2.0 ms).
- pgvector's HNSW scan returns at most `hnsw.ef_search` tuples, whatever the SQL
  `LIMIT` says. With the default of 40, a `LIMIT 50` dense arm returned 40 rows
  on 47 of the 50 benchmark questions, and at 40 the approximate graph missed a
  chunk whose exact rank was 6. The dense arm now sets
  `hnsw.ef_search = min(max(2 × limit, 100), 1,000)` and
  `hnsw.iterative_scan = strict_order` in the same transaction as the query, so
  a filtered scan keeps going instead of returning a short list. Measured on
  the default cell: candidate evidence R@50 78.33% to 80.33%, evidence R@10
  60.67% to 62.67%, evidence MRR 0.4264 to 0.4477. The trace descriptor records
  the resolved `ef_search`.
- A wider budget was measured and rejected. Raising the dense, lexical, fusion
  and rerank budgets from 50 to 150 lowered evidence R@10 from 62.67% to 61.67%,
  evidence MRR from 0.4477 to 0.4423, and raised mean latency from 2.23 s to
  7.17 s. Arm depth was never the constraint on the fused list: of the 13
  references still outside candidate@50, four sit at dense rank 49–99, five at
  158–208, and four at 964 or beyond both arms at depth 1000. A dense rank of 49
  contributes `1/109` to RRF, so dozens of lexical hits outrank it and it never
  reaches the fused top 50; returning it costs time and buys no candidate. The
  lever for those references is per-arm match quality, not budget.
- TEI's reranker is non-deterministic at up to `1.6e-4` for byte-identical
  input, so re-recording a cell reorders 7 of 50 questions. Every reported
  metric moved by 0.00 pp and no question's evidence MRR changed, because the
  swaps only exchange equally irrelevant neighbours. A re-record is therefore a
  new fixture to review, not a new baseline to fear.

The trace descriptor records the _resolved_ flags rather than the raw
environment, so a cell stays attributable after a default changes.

```bash
bun run retrieval:gold:v2                     # regenerate the V2 gold clusters
RETRIEVAL_GRAPH_ENABLED=false RETRIEVAL_DEDUPE=true RETRIEVAL_QUERY_VARIANTS=false \
  bun run retrieval:trace:benchmark -- --out packages/benchmark/data/v2/experiments/dedupe.jsonl
bun run retrieval:report:v2 -- --trace packages/benchmark/data/v2/experiments/dedupe.jsonl \
  --out packages/benchmark/data/v2/experiments/report-dedupe.json --label dedupe
```

The report prints exact and evidence metrics, per-language buckets, candidate
diversity, latency, and a paired bootstrap of fusion order against rerank order
over the same returned passages.

### Production signals

No labels required, and they catch drift that a static golden set cannot:

- Distribution of top-1 and top-k similarity scores. A falling mean or a
  rising share of queries below a similarity floor means the query mix is
  drifting away from the index.
- Empty and low-confidence retrieval rate, and the generator's refusal rate.
- Query-embedding drift against a reference window.
- Every user-reported wrong answer becomes a new golden case.

## Rollout order

Each step is measurable on its own. Do not combine steps.

The chunker is the exception, and it is first. The v1 chunker packed heading
groups into 4,096-character windows and labeled each window with its dominant
section, so 1,490 of 7,245 chunks carried more than one numbered heading and
223 of the 245 chunks holding the SmPC 4.8 ADR-reporting block were labeled
`indications`. Every later stage sat on that index.
[`docs/RETRIEVAL-PLAN.md`](./RETRIEVAL-PLAN.md) is the single-chunker plan:
deletions, the v2 algorithm, contextual-retrieval changes, the Arabic layers,
and the per-phase gates. Phase 1b now implements `chunk-identity-v2` in
`chunk.ts`: one canonical section per chunk, a token budget calibrated to
BGE-M3, repeated table headers, and an isolated ADR-reporting block. The first
read-only preview produced 20,397 chunks; a heading-detector fix (DailyMed body
cross-reference tails were accepted as headings) removed 65 of them, and the
final corpus produces 20,332 chunks with zero mixed sections. That corpus is
indexed in a separate database and measured against a V1 clone with identical
deterministic notes: candidate@50 ties at 72.00%, evidence R@10 rises 42.67% →
51.33%, and rerank p50 falls from 1,914 to 941 ms. V2 with model notes is
measured too (2026-12-08: 43.00% evidence R@10, 65.33% candidate@50, 925 ms
p50), and it does not beat V1-model. See [`benchmark.md`](./benchmark.md) §V2.
Steps 1–4 below
describe the target pipeline; the plan describes how the current one gets
there without measuring the defect as if it were the change.

1. **Index.** `pgvector` + BM25 postings schema, structure-aware chunking, stable
   chunk IDs and content hashes, incremental re-embedding.
2. **Baseline retrieval.** Dense + lexical + RRF, no reranker. Build the golden
   set and record the baseline metrics. This is the reference for everything
   that follows.
3. **Reranker.** Largest single lift. Re-run the golden set; expect recall@5
   to move by double digits.
4. **Contextual retrieval.** Regenerate the index with contextualized text.
   Requires a full re-embed; measure before and after.
5. **Agentic retrieval.** Add the retrieval tool to the Eve agent with a search
   budget, one reformulation round, and a stop condition.
6. **Citations and abstention.** Enforce in code, not in the prompt.
7. **Judge-based generation metrics and production monitoring.**

Stop when the golden set stops moving. If recall@20 is below 90%, no model
upgrade will fix the system: the context is simply not coming back.

## Layout

Mirror the `storage` capability rather than inventing a new shape.

| Concern                                             | Location                                          |
| --------------------------------------------------- | ------------------------------------------------- |
| Offline corpus collection (maintainer batch tool)   | `tooling/collection-lab/`                         |
| Offline raw-source cleaning (maintainer batch tool) | `tooling/cleaning-lab/`                           |
| Chunking and retrieval text models                  | `packages/modules/src/retrieval/`                 |
| Retrieval ports, authorization filters, policies    | `packages/services/src/retrieval/`                |
| Retrieval tables, vector and lexical columns        | `packages/database/src/schema/retrieval.ts`       |
| oRPC contract and procedures                        | `packages/api/src/retrieval/`                     |
| Postgres hybrid retrieval adapter                   | `packages/api/src/adapters/retrieval/postgres.ts` |
| Embedding and reranking provider adapters           | `packages/api/src/adapters/retrieval/`            |
| Composition root                                    | `packages/api/src/composition/retrieval.ts`       |
| Agent retrieval tool                                | `apps/harness/agent/tools/`                       |

`tooling/cleaning-lab/` prepares the corpus offline: it turns the raw collection into
clean Markdown plus an import manifest and stops there. It is not a runtime
path, so it never parses a document in a request. The chunk table, the chunk
identifiers and the contextualization notes are owned by
`packages/modules/src/retrieval/`; the corpus tool no longer contains a
chunker of its own. `retrieval:chunks:preview` runs the production chunker
read-only and writes review files without touching PostgreSQL or an embedding
server.

Provider SDKs stay in the adapters. Domain code depends on ports, never on an
SDK, a vector client, or an embedding API.

## Implemented pipeline

The current slice owns stages 1 to 3 and exposes them to the agent. The
50-question golden set and its deterministic retrieval gate live in
`packages/benchmark`; model-written contextualization is still generated outside
this repository.

A separate, additive `graph-evidence-v1` profile lives in
`packages/modules/src/retrieval/graph-chunk.ts`. It prepares exact source-mapped
evidence units for the graph, offline, and never feeds the hybrid index or alters
a chunk id. The `retrieval:graph:export`, `retrieval:entities:export`,
`retrieval:relationships:export` and `retrieval:links:export` workers write
candidate-only artifacts with exact spans and provenance; they never create
canonical entities or publish a relationship. The approval-gated
`retrieval:graph:import` worker is read-only by default, and `--plan`/`--apply`
require a recorded approval artifact matching exact checksums. A reviewed
subset was recorded by the project owner on 2026-12-05 in
`tooling/rules/approvals/graph-population/approval.json` and was imported and
published historically; that record is now marked `superseded` because its
four checksums no longer match the current artifacts and it is unsigned, so the
importer stays blocked until a new approval is recorded. The broader ontology
and candidate taxonomies remain unapproved. The design history and the
candidate taxonomies are in [`archive/`](./archive/README.md).

The graph _retrieval_ path does not depend on those candidates. It reads the
deterministic register projection described in [KG.md](./KG.md) and in the graph
arm below.

```text
offline:  manifest.jsonl -> structure-aware chunker -> contextual note
          -> BGE-M3 embed -> pgvector halfvec(1024) + BM25 postings
online:   query -> BGE-M3 embed ─┬─> dense search (cosine, HNSW)
                                 ├─> BM25 search (postings, k1=1.2, b=0.75)
                                 └─> graph (anchors + evidence, published only)
          -> reciprocal rank fusion (k=60) -> cross-encoder rerank -> top-k
          -> injection scan -> citation-labelled passages
```

| Concern                       | Implementation                                                               |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Chunking, section codes       | `packages/modules/src/retrieval/chunk.ts`                                    |
| BM25 tokenizer and fusion     | `packages/services/src/retrieval/{tokenize,fusion}.ts`                       |
| Retrieval policy and use case | `packages/services/src/retrieval/{policy,retrieval.service}.ts`              |
| Tables                        | `packages/database/src/schema/retrieval.ts`                                  |
| Idempotent DDL                | `packages/database/src/workers/database/ensure-retrieval.ts`                 |
| Postgres hybrid adapter       | `packages/api/src/adapters/retrieval/postgres.ts`                            |
| Graph reader and bridge       | `packages/api/src/adapters/retrieval/{graph,graph-evidence,graph-bridge}.ts` |
| Graph schema and builder      | `packages/modules/src/retrieval/kg/graph/`                                   |
| Graph build, apply, verify    | `packages/api/src/workers/retrieval/{build,apply,verify}-registry-graph.ts`  |
| Graph publication gate        | `packages/modules/src/retrieval/kg/population/graph-publication.ts`          |
| Embedding and reranker HTTP   | `packages/api/src/adapters/retrieval/{embedding,reranker}.ts`                |
| Composition root              | `packages/api/src/composition/retrieval.ts`                                  |
| Signed internal transport     | `packages/api/src/retrieval/http.ts` + `/api/retrieval/search`               |
| Offline indexer               | `packages/api/src/workers/retrieval/ingest.ts`                               |
| Provenance backfill           | `packages/api/src/workers/retrieval/backfill-provenance.ts`                  |
| Brand expansion               | `packages/services/src/retrieval/expand.ts`                                  |
| Alias import                  | `packages/api/src/workers/retrieval/import-aliases.ts`                       |
| Registry import               | `packages/api/src/workers/retrieval/import-registry.ts`                      |
| Registry adapter              | `packages/api/src/adapters/retrieval/registry.ts`                            |
| Registry transport            | `packages/api/src/retrieval/registry-http.ts` + `/api/retrieval/registry`    |
| Registry agent tool           | `apps/harness/agent/tools/lookup_algerian_registry.ts`                       |
| Wire contract                 | `packages/contracts/src/retrieval.ts`                                        |
| Agent tool                    | `apps/harness/agent/tools/search_medical_corpus.ts`                          |

`ghostinit sync` owns `packages/database/src/schema/index.ts` and
`packages/modules/src/index.ts`, so the retrieval module and schema are
registered by the generator, not by hand.

The generated oRPC router cannot take a new procedure without drift. The agent
therefore reaches retrieval through a signed server-to-server route. The harness
resolves the principal from its own session, signs the envelope with
`EVE_INTERNAL_AUTH_SECRET`, and the route trusts only that signature. The
principal is never read from model output or a public request body.

### Chunk identity

Every chunk carries two keys with different jobs. `chunk_id` is the legacy
positional key (`artifact#section-occurrence#ordinal`). It is the citation key,
it is what the V1 gold labels, and it is never rewritten. `chunk_uid` is the
content-addressed identity: a hash of the document identity, the structural
section path, and the raw chunk text. `document_uid` hashes the source, document,
part and cleaned-document hash, so a revised document is a different document
even when a chunk's text is unchanged.

The identity decides the row; the content hash decides re-embedding. A chunk
whose note is rewritten keeps its `chunk_uid` and gets a new `content_hash`,
which is what forces the re-embed. A chunk that only changes position inside its
section keeps both, so it is not re-embedded; a chunk that moves to a different
section gets a new `chunk_uid`, because the structural path is part of the
identity. An edit near the top of a document does not renumber later chunks,
because the ordinal is not part of the identity.

`retrieval_chunk_identity_history` records every identity change with the
previous and next uid, and `retrieval_chunk_id_map` maps a legacy id to the
identity that currently owns it. A legacy id reused by two different chunk
identities is reported, not guessed.

One limitation is deliberate. The precomputed artifact carries the canonical
section code but not the heading path, so `retrieval:ingest:artifact` anchors
identity on the section code. The Markdown chunker and
`retrieval:identity:backfill` anchor on the structural path. Re-ingesting the
same corpus through the other path therefore produces different `chunk_uid`
values for the same text, which the history table records as a move rather than
a silent rewrite. Citations are unaffected: they use `chunk_id`.

### Section-aware chunking (`chunk-identity-v2`)

`CHUNK_IDENTITY_VERSION` is `chunk-identity-v2` in this checkout, but the live
index was built with the legacy chunker. V2 is a separate profile, not an
in-place rewrite: it changes every positional id and therefore needs its own
gold mapping and baseline.

The V2 chunker splits at section boundaries and never merges RCP 4.1, 4.2, and
4.3. It packs only consecutive subsections of the same top-level section and
canonical code, up to the 800-token soft target. The preview over the same 528
documents has 20,332 chunks, zero mixed sections, a median of 366 tokens, and
1,590 chunks under 40 tokens. Tiny chunks are not crowding the candidate pool:
they were 2.1% of V2 candidates against 7.8% of the index, and only one of the
22 labels missed at candidate@50 had all its descendants tiny.

Measured with deterministic notes on both sides, so chunking is the only
change: V2 evidence R@10 51.33% vs V1 42.67%, candidate@50 72.0% on both, and
rerank p50 941 ms vs 1,914 ms. The paired evidence@10 interval at n = 50 is
−4.33 to +21.67, so this is a favorable direction, not a proven win. The first
V2 run compared V2-deterministic with V1-model and was confounded by the loss
of 7,147 model notes; V1-model vs V1-deterministic costs 20.0 pp evidence@10,
which is larger than the chunking effect. With model notes V2 reaches 43.00%
evidence@10 and 65.33% candidate@50, below V1-model on both, so the chunking
gain does not survive the note change and the note profile stays the open
lever. Exact-id recall is not comparable: one V1 label becomes 208 V2 exact ids
across 39 labels. Full record:
[`packages/benchmark/data/v2/experiments/chunk-identity-v2/`](../packages/benchmark/data/v2/experiments/chunk-identity-v2/README.md).

### Commands

```bash
bun run retrieval:ensure-schema   # create tables, GIN/HNSW indexes, extension
bun run retrieval:ingest:dry      # chunk and report; no database, no embedding server
bun run retrieval:ingest:vectors:dry # validate the precomputed BGE-M3 artifact against the chunker
bun run retrieval:ingest:vectors  # load vectors.npy + chunks.jsonl; no embedding server
bun run retrieval:ingest:artifact:dry # dry-run using the artifact as the corpus snapshot
bun run retrieval:ingest:artifact # index the artifact snapshot, including chunks absent from the local manifest
bun run retrieval:fetch:vectors   # pull embedding-output from R2 and validate it
bun run retrieval:fetch:vectors:check # validate the local artifact only
bun run retrieval:import:r2       # pull, validate, schema, import, postflight
bun run retrieval:import:r2:dry   # pull, validate, chunk dry run; no database write
bun run retrieval:ingest          # embed changed chunks through RETRIEVAL_EMBEDDING_URL
bun run retrieval:ingest --force  # re-embed every selected chunk
bun run retrieval:ingest --prune  # delete documents absent from the manifest
bun run retrieval:backfill-provenance          # metadata-only: dates, status, review flag
bun run retrieval:backfill-provenance -- --dry-run
bun run retrieval:import-aliases               # brand -> substance expansion table
bun run retrieval:import-aliases -- --dry-run
bun run retrieval:import-registry              # merge the two register catalogues
bun run retrieval:import-registry -- --dry-run
bun run retrieval:graph:build -- --dry-run          # validate the registry graph; write nothing
bun run retrieval:graph:build                       # write the deterministic graph artifact
bun run retrieval:graph:apply                       # verify the artifact and print the Neo4j plan
bun run retrieval:graph:apply -- --apply            # write the registry graph to Neo4j
bun run retrieval:graph:verify                      # compare Neo4j against the artifact; read-only
bun run retrieval:graph:export -- --dry-run     # validate graph evidence chunks; write nothing
bun run retrieval:graph:export                  # write versioned graph evidence files
bun run retrieval:entities:export -- --dry-run        # validate candidate entity extraction; write nothing
bun run retrieval:entities:export                     # write candidate-only mention artifacts
bun run retrieval:relationships:export -- --dry-run   # validate candidate relationships; write nothing
bun run retrieval:relationships:export                # write candidate-only relationship artifacts
bun run retrieval:links:export -- --dry-run           # validate candidate entity links; write nothing
bun run retrieval:links:export                        # write candidate-only link artifacts
bun run retrieval:graph:evaluate -- --dry-run         # validate artifacts and gold scopes; write nothing
bun run retrieval:graph:evaluate                      # write a deterministic evaluation report
bun run retrieval:graph:import -- --validate-only     # validate graph inputs; no Neo4j connection
bun run retrieval:graph:import -- --plan --approval <approval.json>
bun run retrieval:graph:import -- --apply --approval <approval.json>
```

`retrieval:ingest:vectors` reads the embedding lab's `manifest.json`,
`chunks.jsonl` and `vectors.npy`. It re-chunks the corpus with the production
chunker, joins every chunk by `chunk_id`, and requires the artifact's
`text_sha256` to equal the chunker's `contentHash`. A changed chunk, a missing
vector or a checksum mismatch stops the import instead of indexing stale text.
The artifact manifest pins the BGE-M3 revision and the SHA-256 of both files;
the revision is stored on every chunk so two revisions cannot be mixed
silently. This path needs no embedding server. The HTTP path is still required
for query embedding at runtime.

`retrieval:ingest:artifact` uses the artifact as the corpus snapshot instead of
re-chunking the local cleaning output. It is for the benchmark index when the
cleaning corpus has drifted from the artifact: chunk ids, section codes and
content hashes come from `chunks.jsonl`, and manifest metadata is joined where
the artifact id still exists. Documents without a manifest row are indexed with
`partial_provenance: true` in their metadata; the dry run reports their count.
This mode is not for rebuilding the production index from current sources.

`retrieval:import:r2` is the end-to-end path. It pulls the `embedding-output`
dataset from R2 through the shared storage module, validates the artifact with
the lab's own `pipeline/validate.py` (manifest checksums, row alignment, chunk
ids, text hashes, model revision and dimensions), runs the production chunker
as a dry run, applies `retrieval:ensure-schema`, delegates the write to
`ingest.ts --vectors`, and reads the database back. It fails before writing if
the remote tree has no `embeddings/manifest.json` marker, if the artifact
predates the current corpus, or if the database would mix models or revisions.
The write itself is idempotent: an unchanged artifact reports
`embeddedChunks=0` and `reusedChunks` equal to the chunk count on the second
run.

Use `--artifact <dir>` or `--no-pull` to import an offline directory without
touching R2; both still validate. `--dry-run` stops after the chunker dry run
and never creates the schema. `--force` re-embeds and retokenizes every
selected chunk, and `--prune` deletes documents absent from the manifest.
Set `POSTGRES_DB` to import into a scratch database without changing the
default one.

The indexer is incremental: a chunk is re-embedded only when its content hash,
embedding model or embedding revision changed, and its postings are rebuilt
only when the chunk or the tokenizer version changed. Documents that disappear
from the manifest are deleted only under `--prune`, on an unfiltered run.

### Embedding-space changes and `--rebuild`

Every writer reads the stored `(embedding_model, embedding_revision)` pairs
before writing and fails closed when the incoming space differs - including a
null incoming revision against a pinned index, and a pinned revision against an
unknown stored one. The refusal lists every stored space with its chunk count.
`retrieval_index_meta` is written from the run's actual model and revision,
never from `max(embedding_revision)`, which would report a mixed index as one
revision.

`retrieval:ingest --rebuild` is the explicit escape hatch, and it is
**destructive and in place**:

- it requires a full, unfiltered run;
- it deletes every chunk (and its postings, by cascade) and index-meta row whose
  model/revision differs from the incoming space, _before_ embedding anything;
  rows that already match are kept and reused;
- it has no automatic rollback. If the embedding server fails mid-run, the old
  vectors are already gone. The write is idempotent per document, so recovery is
  to fix the cause and re-run the same command (it re-embeds what is missing),
  or to restore a database backup. Take a backup before rebuilding.

This is a deliberate, documented deviation from the "rebuild into a new table
and swap" policy stated in `AGENTS.md` and `RETRIEVAL-PLAN.md` section 11. The
swap has not been implemented or verified against a live PostgreSQL in this
checkout; the in-place rebuild keeps the fail-closed guard and is the only path
exercised here. Its risk is the mid-run window above, not a silent mix.

The HTTP embedding path cannot read a revision from the server: the TEI/OpenAI
response carries none. `RETRIEVAL_EMBEDDING_REVISION` lets the operator assert
the revision of the served snapshot; it is stored on every chunk and in
`retrieval_index_meta` exactly like the precomputed artifact's pinned revision.
When it is unset (or empty), `embedding_revision` stays null: null against null
passes, but a pinned index fails closed and the message names the stored space.
The assertion is the operator's statement about what the server is serving, not
a measurement. A wrong assertion is therefore an explicit decision the guard
cannot detect, and `--rebuild` remains the destructive alternative that
discards the stored vectors and rebuilds in place. Do not trust an HTTP-built
index across a model update unless the served revision is pinned.

### Dates and extraction quality

Every returned passage carries four timestamps. They answer different
questions and are never merged:

| Field             | Source                                                    | Populated | Meaning                                              |
| ----------------- | --------------------------------------------------------- | --------- | ---------------------------------------------------- |
| `publicationDate` | manifest `publication_date`                               | 498/528   | when the regulator issued or last revised the source |
| `collectedAt`     | manifest `collected_at`                                   | 528/528   | when this system fetched it                          |
| `extractedAt`     | extraction report `extracted_at`, else cleaning timestamp | 528/528   | when this system parsed and normalised it            |
| `indexedAt`       | `retrieval_chunks.created_at`                             | 528/528   | when the chunk entered the vector index              |

`publicationDate` is the currency of the clinical claim. A label published in
2013 and extracted in 2026 is old evidence; reporting the extraction date in
its place would tell the reader the opposite of the truth. The wire contract
therefore renders a single `citationStamp` server-side:

```text
ANPP SmPC · published 2021-11-29 · extracted 2026-11-21
```

The agent copies that stamp verbatim and never formats a date itself. When the
source never stated a publication date the stamp says `published unknown`, and
the extraction date is not substituted. A stamp gains `· partial extraction`
when the extraction report recorded `PARTIAL`, and `· review required` when the
document was flagged for human review.

Extraction status and the review flag live in
`retrieval_documents.metadata` (`extraction_status`, `review_required`,
`extracted_at`). The ingest worker writes them from the extraction report on
every run; the corpus data is not committed, so a checkout without that report
indexes documents with no status rather than inventing one. For an index built
before this metadata existed, `retrieval:backfill-provenance` updates the rows
in place: it touches only `metadata`, never `content_hash`, `embedding`, or the
HNSW index, and it is idempotent.

### Brand expansion

The corpus is written with substance names while Algerian users ask with
brands. Measured: 775 of the 2,144 known brands (36.1%) never occur in the
indexed text, so neither arm can reach them. `retrieval_aliases` maps a folded
brand to the substance labels its products use, imported from the lab's
`name_map.csv` with `retrieval:import-aliases`.

Expansion appends at most four substance tokens to the lexical query; it never
replaces the brand, because the brand is the term that identifies the product.
The same expanded string is used for reranking, which matters: a cross-encoder
has never seen `COZAAR` either, and measured against the local index the
unexpanded query put an unrelated paracetamol/codeine chunk above losartan.
With the substance in the rerank query, `COZAAR indications` returns three
losartan chunks at 0.88-0.95.

Brands that cover more than one substance are **not** expanded. 304 of 2,113
folded brands are ambiguous (`COPARAMOL` is paracetamol alone and paracetamol
with codeine); they are returned in `diagnostics.ambiguousAliases` so the agent
asks which product the user means instead of silently dosing a combination
product as a single agent.

### Registry lookup

Registration status, dispensing schedule, holder, pack, generic/reference and
withdrawal are rows, not passages. `retrieval_products` merges the Ministry
nomenclature (9,595 rows) with Pharm'Net (9,560); 9,448 registration numbers
appear in both. Nomenclature wins every field it carries, Pharm'Net fills
`observation` and `shelf_life_months`, and the importer reports every
disagreement instead of resolving it silently.

A registration number alone is not a product identity: one dossier can carry
several brand names (`LYANA` and `YASMINE` share `285/11 H 078/21`). The table
therefore keys on registration number + folded brand + folded dosage and
collapses pack variants. Keying on the registration number dropped five brands
and fifty rows. Lookups fold accents on both sides: the register mixes
`PARACÉTAMOL` and `PARACETAMOL`, and a pharmacist may type either.

The agent reaches it through `lookup_algerian_registry`, which signs the same
envelope as retrieval and calls `/api/retrieval/registry`. The route needs no
embedding server, so a register question still answers while the models are
down. Every response carries a server-rendered disclaimer: a register row is
never an indication, a dose, or a recommendation. A `withdrawn` or
`non_renewed` status is a safety fact, not noise, and is returned by default.
`total` reports how many rows match before the page limit, so "how many
paracetamol products are registered" is answerable without paging.

### Drug interactions (ANSM Thesaurus)

The ANSM Thesaurus of drug interactions is the institutional interaction table:
a pair and one of four constraint levels (contre-indication, association
déconseillée, précaution d'emploi, à prendre en compte). It is a **foreign
institutional reference** (authority level 3): it supplements the Algerian
SmPC and never replaces it. The last edition is September 2023; ANSM stopped
updating it and points to the SmPC as the reference.

`tooling/cleaning-lab/thesaurus.py` parses the official PDFs offline (text
layer, no OCR) into `thesaurus-interactions.jsonl`, `thesaurus-classes.jsonl`
and a manifest with the input SHA-256 and counts. On the September 2023
edition it reads 3,218 partner entries, merges the mirrored entries into 1,697
unique pairs, maps 173 therapeutic classes with 2,086 substance memberships,
and skips 2 entries whose level was unreadable. `bun run
retrieval:import-interactions` imports the JSONL into `retrieval_interactions`
and `retrieval_interaction_classes` (`--dry-run` previews, `--prune` deletes
rows no longer in the input).

The lookup is deterministic SQL, not a retrieval arm: an input expands to
itself plus its Thesaurus classes, so `warfarine + paracétamol` finds the
class-level `antivitamines K + paracétamol` entry. The agent reaches it through
`check_interaction` → `/api/retrieval/interactions`, which needs no embedding
server. Every row carries the level, every ANSM label, the risk text, the
source URL and the edition. An empty result is never a clearance: the response
always carries an `absenceNotice` saying it is not evidence that the
combination is safe, and the agent repeats it.

### Graph arm

The graph arm is the third RRF list beside dense and BM25. It is on by default
whenever Neo4j is configured; `RETRIEVAL_GRAPH_ENABLED=false` is the explicit
off switch. It never replaces the hybrid pipeline: a graph outage is caught by
the service, recorded as `diagnostics.graph = "failed"`, and the hybrid result
is returned. A graph-only candidate survives when both hybrid arms are empty.

The graph is a derived projection of the Postgres register, rebuilt
deterministically from `retrieval_products`, `retrieval_documents`, the
collection lab's medicine map and the source registry. It is not a second source
of truth, no model writes to it, and deleting it loses no fact.
[KG.md](./KG.md) is the normative contract: nine nodes, nine edges, canonical
ids, and the build/apply/verify commands.

**Published only.** The reader starts from `GraphEntity` nodes whose label or
aliases contain a query term, expands one hop, and returns text evidence only
when the entity, the relationship, and the neighbour all satisfy the same
triple:

```text
publicationState = "published"
reviewState      = "approved"
observationState = "promoted"
```

The Cypher predicate is the first gate and `isPublishedGraphRecord` re-checks
every returned row in TypeScript, so a future query edit cannot widen what is
served. Candidate, quarantined, superseded, and retracted records never enter
the candidate set. Entities and relationships must also carry the reader's
`GRAPH_SCHEMA_VERSION`; the lifecycle triple alone does not identify the
property vocabulary. A one-hop neighbour scores half the strongest seed.

**Seed terms.** The seed is a substring test on folded labels and aliases, not a
scored lexical search, so the graph drops terms that cannot name an entity:
measurements (`1000`), function words (`de`, `pour`, `une`), and generic section
words (`traitement`, `posologie`, `indication`). `CONTAINS` has no IDF; without
that filter `de` matches `acide`, `codéine` and `hydrochlorothiazide`, and `mal`
matches `MALEATE`, which pulls unrelated dossiers into the arm. The lexical arm
keeps those terms because BM25 already discounts them. The ontology has no
indication edge, so an indication-only query such as
`traitement de l'hypertension` produces no anchors; the class is reachable as
`antihypertenseur`.

**Two bridges.** Evidence attached as `HAS_EVIDENCE` text spans joins on
`artifactId` plus the exact evidence `quote` contained in raw
`retrieval_chunks.content`. `legacyChunkId` is diagnostic only: the same id can
describe different text in the graph and hybrid profiles, so it is never a
lookup key. Graph anchors also carry the dossier ids they resolved to
(`medicineIds`), and the structural bridge selects the chunks of those dossiers.
The anchor resolves the dossier; the query terms order the passages inside it:
first by distinct matching terms in `retrieval_chunk_terms`, then
`authority_level ASC, ordinal ASC, chunk_id ASC`; chunks that match no term
follow. The chunk budget is split evenly across the resolved dossiers, with the
remainder going to the highest-ranked anchors, so one huge dossier cannot
consume every row before the others are read. A chunk that belongs to several
dossiers is returned once, at its best rank. A chunk reachable from several
anchors takes the strongest anchor score. The
anchor bridge is what makes a registry-only graph useful: a brand the corpus
never spells out still reaches the right dossier, without inventing evidence
that does not exist. Both bridges apply every `RetrievalFilter`, the active
embedding model and `injection_risk = false` inside SQL before ranking.

**Scores and diagnostics.** Graph candidates are capped at
`RETRIEVAL_LIMITS.graphCandidates` (30) and fused by rank like the other arms.
Returned chunks expose `scores.graph` and `scores.graphRank`; diagnostics expose
`graph` (`applied`, `disabled`, or `failed`), `graphCandidates`, and
`graphBuildId`. The build id is read from the published `GraphEntity` nodes the
arm matched, so it names the graph the evidence came from; it is null when the
arm was disabled, failed, matched nothing, or saw two builds at once. The
retrieval wire and agent evidence carry the same id to the source panel.

### Serving the models

Query embedding and reranking need an HTTP endpoint, not a particular server.
The adapters speak TEI's `/embed` and `/rerank` shapes, so the reference server
is Text Embeddings Inference, pinned by digest in `docker-compose.yml`:

```bash
docker compose --env-file .env.local --profile retrieval up -d
```

Both services sit behind the `retrieval` profile, so a checkout without a GPU
still runs `docker compose up` unchanged. The image is pinned by digest because
a TEI minor release can change tokenization or kernels; the weights are mounted
read-only from a local snapshot because the corpus records the revision that
produced its vectors, and serving a different one would put queries and
documents in different embedding spaces.

| Service                | Model                     | Port |
| ---------------------- | ------------------------- | ---- |
| `retrieval-embeddings` | `BAAI/bge-m3`             | 8081 |
| `retrieval-reranker`   | `BAAI/bge-reranker-v2-m3` | 8082 |

The reranker declares `depends_on` the embedding service's health, so a compose
start serializes the two CUDA backends. Starting both at once can leave the
second one stuck in backend startup on WSL, where the container never answers
its healthcheck even though the GPU has free memory.

`depends_on` only orders `compose up`. A Docker daemon or WSL restart applies
the restart policy independently and can start both containers at once, which
is the path that produced a restart loop. Both services therefore run through
`docker/retrieval/tei-entrypoint.sh`; the reranker sets
`TEI_WAIT_FOR_HEALTH=retrieval-embeddings:80` and does not initialize its CUDA
backend until the embedding server answers `/health`. The gate is inside the
container, so it covers every restart path, and it logs a `startup gate:` line
that names how long it waited.

### CPU-only host

The compose service reserves an NVIDIA GPU. A CPU TEI image can serve BGE-M3
without one, but it needs more resident memory than the model file alone
suggests. The working local recipe is:

1. Give the Docker/WSL VM an integer memory setting in `%USERPROFILE%\.wslconfig`
   (`memory=6GB`, `swap=4GB`). A decimal value such as `5.5GB` was ignored by
   WSL 3.0.5 and left the VM at its 3.7 GB default; `6GB` was applied.
2. Stop unrelated containers, then start Postgres, Neo4j and Redis. The CPU
   embedding container needs a 4.6 GB limit while the registry graph is live.
   Set `RETRIEVAL_GRAPH_TIMEOUT_MS=10000` as well: the 3 s default times out on
   the post-publication graph arm, while 10 s returns 30 graph candidates.
3. Run the CPU image with float32. The ONNX runtime rejects float16, and the
   Candle fallback exits 137 while loading the 2.3 GB PyTorch snapshot:

```bash
docker run -d --name retrieval-embeddings-cpu \
  --memory 4600m --memory-swap 6g --shm-size 1g \
  -p 127.0.0.1:8081:80 \
  -v "$PWD/tooling/embedding-lab/models/bge-m3:/data:ro" \
  ghcr.io/huggingface/text-embeddings-inference:cpu-1.8 \
  --model-id /data --port 80 --dtype float32 --pooling cls \
  --auto-truncate --max-batch-tokens 512 --max-client-batch-size 8
```

The model loads in roughly 3.5 GB and warms up in about three to four minutes
on this host. The truncation limit is safe for query embedding, where the query
is much shorter than a chunk; do not use this query-only server to re-embed the
corpus, whose chunks require the full 1024-token window. Set
`RETRIEVAL_EMBEDDING_URL=http://127.0.0.1:8081` locally.

TEI requests are sent with `truncate: true`
(`packages/api/src/adapters/retrieval/embedding.ts`): text longer than the
server's window is embedded truncated while the stored chunk text stays
complete. The chunker caps a chunk at 1,024 tokens, well under BGE-M3's
8,192-token context, so corpus chunks are not truncated on the GPU server; the
truncation matters only for a caller that sends raw long text, or for the
512-token query-only CPU server above, which must never ingest the corpus. A
future adapter could fail instead when the server reports truncation.

A warm live query
returned three cited chunks with 6.7 s embedding, 1.3 s dense, 1.6 s lexical
and 3.6 s graph time (30 graph candidates); the reranker remains disabled
because `RETRIEVAL_RERANKER_URL` is unset. The first query after a server
restart takes longer because model warm-up is not free.

The CPU reranker is not viable on this host. The f16 Candle backend scored only
8 texts in 108 s, so a 50-candidate pool would take minutes. Keep
`RETRIEVAL_RERANKER_URL` unset on a CPU-only host; the GPU compose profile is
required for the cross-encoder.
The downloaded snapshot in `tooling/embedding-lab/models/bge-m3` is reusable;
it is gitignored and does not need to be downloaded again.

Verify the serving contract with:

```bash
bun run stack:verify
```

WSL2 keeps the memory its Docker workload touched and does not return cached
model files on its own. Without a policy the VM grows to 50% of host RAM and
stays there. The workstation's `%USERPROFILE%\.wslconfig` bounds it:

```ini
[wsl2]
memory=12GB
swap=4GB
autoMemoryReclaim=gradual
sparseVhd=true
```

Measured with both models resident: 6.7 GiB of weights, 0.9 GiB Neo4j, ~1.5 GiB
cache, ~10.5 GiB total in a 11.68 GiB VM. That is the workload, not a leak; the
policy stops the unbounded growth and hands cache back to Windows. Changing the
file requires `wsl --shutdown` and a Docker Desktop restart to take effect.

Measured on an RTX 3060: TEI's vectors match the ones already indexed at cosine
0.9996 minimum / 0.9998 mean (TEI approximates GeLU with tanh), and the
reranker separates a matching indication from an unrelated one at 0.99 vs 0.09.

The reranker adapter splits requests into `RETRIEVAL_RERANKER_BATCH_SIZE`
documents because TEI rejects a `texts` array larger than its
`max_client_batch_size` (32 by default). Scores are comparable across batches,
so the adapter merges them by score and re-indexes against the caller's
original order.

The rerank window covers the whole fusion window. A chunk found by only one arm
sits low in the fused order by construction; a narrower window discards exactly
the identifier and paraphrase hits the two arms exist to catch. Measured: an
English question put the correct French chunk at fused position 33 of 50, and
the reranker scored it 0.99 — but a 30-candidate window never showed it to the
reranker.

### Configuration

Server-only variables, read by `packages/api/src/adapters/retrieval/config.ts`:

| Variable                          | Default                                             | Meaning                                                                      |
| --------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------- |
| `RETRIEVAL_EMBEDDING_URL`         | required                                            | BGE-M3 endpoint, TEI `/embed` or OpenAI `/v1/embeddings`                     |
| `RETRIEVAL_EMBEDDING_MODE`        | `tei`                                               | `tei` or `openai`                                                            |
| `RETRIEVAL_EMBEDDING_MODEL`       | `BAAI/bge-m3`                                       | Stored on every chunk; changing it forces re-embedding                       |
| `RETRIEVAL_EMBEDDING_REVISION`    | unset                                               | Operator assertion of the served snapshot's revision; stored on every chunk  |
| `RETRIEVAL_EMBEDDING_DIMENSIONS`  | `1024`                                              | Must stay 1024 to match the `halfvec` column                                 |
| `RETRIEVAL_EMBEDDING_API_KEY`     | unset                                               | Sent as `Authorization: Bearer` when set                                     |
| `RETRIEVAL_EMBEDDING_TIMEOUT_MS`  | `20000`                                             | Per-request timeout                                                          |
| `RETRIEVAL_EMBEDDING_BATCH_SIZE`  | `16`                                                | Texts per request, capped at 64                                              |
| `RETRIEVAL_RERANKER_URL`          | unset                                               | TEI `/rerank`; unset returns fusion order                                    |
| `RETRIEVAL_RERANKER_MODEL`        | `BAAI/bge-reranker-v2-m3`                           | Model name reported in diagnostics                                           |
| `RETRIEVAL_RERANKER_API_KEY`      | unset                                               | Sent as `Authorization: Bearer` when set                                     |
| `RETRIEVAL_RERANKER_TIMEOUT_MS`   | `10000`                                             | Per-request timeout, applied to each batch                                   |
| `RETRIEVAL_RERANKER_BATCH_SIZE`   | `32`                                                | Documents per request, capped at 64; match TEI's `max_client_batch_size`     |
| `RETRIEVAL_REQUIRE_RERANK`        | `false`                                             | Fail the request instead of degrading                                        |
| `RETRIEVAL_DEDUPE`                | `true`                                              | Collapse byte-identical normalized text within one artifact or medicine      |
| `RETRIEVAL_QUERY_VARIANTS`        | `false`                                             | Deterministic Arabic glossary expansion fused with RRF; off by default       |
| `RETRIEVAL_FUSION_STRATEGY`       | `rrf`                                               | `rrf`, `union`, or `reserved-graph`; defaults reproduce the baseline         |
| `RETRIEVAL_FUSION_RRF_K`          | `60`                                                | RRF rank constant; lower values sharpen the rank advantage                   |
| `RETRIEVAL_FUSION_WEIGHT_DENSE`   | `1`                                                 | Rank weight of the dense arm in RRF                                          |
| `RETRIEVAL_FUSION_WEIGHT_LEXICAL` | `1`                                                 | Rank weight of the lexical arm in RRF                                        |
| `RETRIEVAL_FUSION_WEIGHT_GRAPH`   | `1`                                                 | Rank weight of the graph arm in RRF                                          |
| `RETRIEVAL_FUSION_VARIANT_WEIGHT` | `1`                                                 | Rank weight of an expanded-query list in RRF                                 |
| `RETRIEVAL_FUSION_CANDIDATES`     | `50`                                                | Hybrid candidates kept after fusion, before the rerank pool                  |
| `RETRIEVAL_GRAPH_RESERVED`        | `0`                                                 | Graph-only candidates appended to the pool under `reserved-graph`            |
| `RETRIEVAL_RERANK_CANDIDATES`     | `50`                                                | Candidates sent to the reranker; `reserved-graph` requires fusion + reserved |
| `RETRIEVAL_GRAPH_ENABLED`         | on when Neo4j is configured                         | `false` disables the published-graph arm; `true` requires Neo4j credentials  |
| `NEO4J_HTTP_URL`                  | unset (graph arm off)                               | Neo4j HTTP endpoint; a real URL enables the arm when the flag is unset       |
| `NEO4J_USER`                      | required for the graph arm                          | Neo4j user                                                                   |
| `NEO4J_PASSWORD`                  | required for the graph arm                          | Neo4j password                                                               |
| `NEO4J_DATABASE`                  | `neo4j`                                             | Neo4j database name                                                          |
| `RETRIEVAL_GRAPH_TIMEOUT_MS`      | `3000`                                              | Per-transaction Neo4j timeout; a slow graph degrades to hybrid               |
| `RETRIEVAL_GRAPH_ENTITY_LIMIT`    | `24`                                                | Seed entities matched from the query                                         |
| `RETRIEVAL_GRAPH_NEIGHBOR_LIMIT`  | `48`                                                | One-hop published neighbours                                                 |
| `RETRIEVAL_GRAPH_EVIDENCE_LIMIT`  | `160`                                               | Text-span evidence rows read from Neo4j                                      |
| `RETRIEVAL_GRAPH_CHUNK_LIMIT`     | `200`                                               | Chunks each graph bridge may inspect                                         |
| `RETRIEVAL_GRAPH_CANDIDATE_LIMIT` | `30`                                                | Graph candidates handed to fusion                                            |
| `RETRIEVAL_EMBEDDING_MODEL_DIR`   | `./tooling/embedding-lab/models/bge-m3`             | Compose-only host path mounted at `/data`                                    |
| `RETRIEVAL_RERANKER_MODEL_DIR`    | `./tooling/embedding-lab/models/bge-reranker-v2-m3` | Compose-only host path mounted at `/data`                                    |

The default enables the arm when `NEO4J_HTTP_URL` is a real URL. An explicit
`RETRIEVAL_GRAPH_ENABLED=true` without `NEO4J_HTTP_URL`, `NEO4J_USER`, and
`NEO4J_PASSWORD` fails closed with `RETRIEVAL_NOT_CONFIGURED`; placeholder
values are rejected. `NEO4J_DATABASE` defaults to `neo4j`.

`RETRIEVAL_EMBEDDING_URL` is required for query embedding at runtime and for
the HTTP ingest path. `retrieval:ingest:vectors` does not read it: the model
name and revision come from the artifact manifest.

#### Fusion policy

`RETRIEVAL_FUSION_STRATEGY` selects how the arm lists are combined. `rrf` is
weighted reciprocal-rank fusion truncated to `RETRIEVAL_FUSION_CANDIDATES`;
`union` is the same scoring without the hybrid truncation, so it is exactly
`rrf` whenever `RETRIEVAL_FUSION_CANDIDATES >= RETRIEVAL_RERANK_CANDIDATES`.
It is a depth control, not a second algorithm. `reserved-graph` fuses the
hybrid lists to `RETRIEVAL_FUSION_CANDIDATES` and then appends up to
`RETRIEVAL_GRAPH_RESERVED` graph-only candidates, widening the pool rather than
displacing hybrid slots; it requires
`RETRIEVAL_RERANK_CANDIDATES >= RETRIEVAL_FUSION_CANDIDATES + RETRIEVAL_GRAPH_RESERVED`
and fails closed otherwise.

The policy is resolved once when the service is constructed. No request field
can change a weight, a depth, or a strategy. Measured on the 50-question golden
set, a 100-candidate pool raises candidate evidence recall from 81.0% to 86.0%
and lowers evidence R@10 from 64.67% to 59.67% (paired MRR delta −0.0112,
95% CI [−0.0242, −0.0016]); reserved graph slots are a wash at the top. The
numbers, per-language split, and intervals are in `docs/benchmark.md`.

The same knobs make the arm ablation explicit. Setting
`RETRIEVAL_FUSION_WEIGHT_LEXICAL=0` leaves the dense list; setting
`RETRIEVAL_FUSION_WEIGHT_DENSE=0` leaves the lexical list. On the same 50
questions, with the same reranker and graph off: dense-only 64.67% evidence
R@10 / 0.4498 MRR, sparse-only 41.00% / 0.2832, hybrid RAG 62.67% / 0.4477,
RAG-graph 64.67% / 0.4512. Dense-only is not worse than hybrid within the
paired interval, and sparse-only returns zero candidates for 5 of 10 Arabic
questions. This does **not** justify removing the lexical arm: the set contains
no SKU, lot, code, or exact dosage-string query, which is the case BM25 exists
for. The table and intervals are in `docs/benchmark.md` §Dense, sparse, RAG and
RAG-graph.

#### Trace diagnostics

The service records evaluation-only diagnostics on the result; the benchmark
worker writes them to the trace. They are never returned to the model.

| Field                                | Meaning                                                                                                                                                                                                                           |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fusionStrategy`                     | Policy that produced the list: `rrf`, `union`, or `reserved-graph`.                                                                                                                                                               |
| `rerankPool`                         | Number of distinct candidates handed to the reranker. It can be below the configured cap when lists overlap.                                                                                                                      |
| `candidateArms` / `candidate_arms`   | Every arm list as it entered fusion: arm, query variant, chunk id, score, rank.                                                                                                                                                   |
| `candidateOrder` / `candidate_order` | The reranked pool in order, with the cross-encoder score.                                                                                                                                                                         |
| `candidateChunkIds`                  | The fused ids before the 12-passage result limit.                                                                                                                                                                                 |
| `timings`                            | `embeddingMs`, `denseMs`, `lexicalMs`, `graphMs`, `loadMs`, `fusionMs`, `rerankMs`. The arm timings run in parallel and are summed over query variants, so they do not add up to `elapsedMs`; `rerankMs` is on the critical path. |

These fields exist so a fusion policy can be replayed and a regression audited
without re-running the index. `bun run retrieval:diagnose` reads them to
classify every gold cluster as `found`, `rerank-loss`, `fusion-loss`, or
`arm-miss`.

### What is deliberately deferred

- The golden set and the recall/precision/MRR/nDCG@10 gate are implemented in
  `packages/benchmark` (`benchmark retrieval evaluate`). The first measured
  baseline has recall@20 well below the 90% target, so retrieval quality is the
  next tuning workstream, not a model upgrade.
- Query reformulation. The agent gets one tool call budget, not a retrieval
  loop; add a second round only when the golden set shows multi-hop misses.
- Graph retrieval quality now has a measured baseline on the 50-question set:
  the published arm adds one graph-exclusive gold cluster and is a wash at
  top-10 under the default policy. See `docs/benchmark.md`; `KG.md` carries the
  coverage limits.
