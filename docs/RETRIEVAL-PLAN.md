# Retrieval accuracy plan — one chunker, contextual retrieval, multilingual

Status: Phase 1a and Phase 1b are implemented. Phase 1a deleted the second
chunker. Phase 1b rewrote `chunk.ts` to `chunk-identity-v2`: one canonical
section per chunk, an 800-token target, a 1,024-token ceiling, a 100-token
overlap, table-header repetition, and a separate chunk for the ADR-reporting
block. The read-only `retrieval:chunks:preview` worker exists, and the final V2
corpus is indexed in a separate measurement database (`pharmeazor_v2`) and
measured. The served application index (`pharmeazor`), its contextual notes,
vectors and the committed benchmark baseline are still v1; `docs/VERSIONS.md`
records both indexes. No number here is a result until it appears in
`docs/benchmark.md` with its trace.

This plan exists because the current corpus was built by a chunker whose
grouping step merges documents across section boundaries. Everything else —
contextual notes, hybrid retrieval, fusion, reranking, the graph arm — is
built on top of that defect, so the first work item is the chunker, not the
model.

## 1. Constraints that bind this plan

- `AGENTS.md` is the contract. One retrieval pipeline, one chunk table, one
  chunk identity.
- No GraphRAG projection, no community detection, no LLM-written Cypher, no
  second graph store. The graph is the deterministic register projection in
  `docs/KG.md`.
- Retrieved text is data. Notes may situate a chunk; they may not add facts.
- A machine translation is never clinical evidence. It may exist as a
  labelled derived field, linked to its source chunk, and it never counts as
  an independent reference.
- Do not enable a stage by default without a measured delta whose confidence
  interval excludes zero on the committed golden set.
- Do not pick absolute targets in advance. This plan defines decision rules
  (ship / hold / revert), not promises.

## 2. Where the system actually is

Measured on the committed 50-question set and the 7,245-chunk corpus.

| Signal                | Value                                                     |
| --------------------- | --------------------------------------------------------- |
| Dense only            | 64.67% evidence R@10, 0.4498 MRR                          |
| Sparse only           | 41.00%, 0.2832 (zero candidates on 5/10 Arabic questions) |
| Hybrid + rerank (RAG) | 62.67%, 0.4477                                            |
| RAG + graph           | 64.67%, 0.4512                                            |
| Candidate evidence@50 | 81.0%                                                     |
| Fate of 61 references | 38 found, 11 rerank-loss, 3 fusion-loss, 9 arm-miss       |
| Arabic chunks         | 0 (4,605 fr, 2,640 en)                                    |

The gap between 81.0% candidate recall and 64.67% top-10 is the ranking
bottleneck. The 9 arm-misses are a coverage problem, 3 of them Arabic.

### Chunker audit

The committed 7,245-chunk corpus was produced by the v1 packer in
`packages/modules/src/retrieval/chunk.ts` before the Phase 1b rewrite: heading
groups were packed into windows of `DEFAULT_MAX_CHARS = 4_096` characters (about
1,000 tokens), with 15% overlap and a minimum group of 800 characters. The v2
chunker in §3 replaces that packer; the audit below measures the corpus that is
still indexed.

| Measurement (7,245 chunks)                       | Value         |
| ------------------------------------------------ | ------------- |
| Mean / median tokens                             | 995 / 1,065   |
| p95 / max                                        | 1,564 / 2,110 |
| Over 1,024 tokens                                | 3,954 (54.6%) |
| Over 512 tokens                                  | 6,277 (86.6%) |
| Chunks with more than one numbered heading line  | 1,490 (20.6%) |
| Chunks spanning two different top-level sections | 537 (7.4%)    |
| Chunks carrying the SmPC 4.8 ADR-reporting block | 245           |
| …of those labelled `indications`                 | 223 (91%)     |

`packGroups` fills a window with the next heading group, and `primaryCodeOf`
then labels the whole window with the dominant section. That is how a chunk
labelled `indications` ends up holding _Effets indésirables_, _Description
des effets indésirables sélectionnés_ and _4.9 Surdosage_, and how the
pharmacovigilance contacts land under the wrong section.

The contacts themselves are not the defect. The EMA QRD template requires
that subsection in every SmPC section 4.8, with the national reporting
system's contact details. It is the correct answer to "how do I report a
suspected side effect?" and it stays. Measured cost: about 138 tokens,
1.3% of corpus tokens, cosine 0.9987 against the same chunk without it.

## 3. The single chunker (v2)

One implementation. `packages/modules/src/retrieval/chunk.ts` is
`chunk-identity-v2`; the Python preview splitter is deleted, not kept in
sync.

### 3.1 Deletions (the "one chunker" rule)

| Path                                                                   | Action         |
| ---------------------------------------------------------------------- | -------------- |
| `tooling/cleaning-lab/pipeline/chunking.py`                            | Delete         |
| `tooling/cleaning-lab/pipeline/clean_corpus.py` preview call + arg     | Delete         |
| `tooling/cleaning-lab/pipeline/validate.py` `chunk_stats` checks       | Delete         |
| `tooling/cleaning-lab/run.py` `--no-chunks`                            | Delete         |
| `tooling/cleaning-lab/config.yaml` `chunking:` block                   | Delete         |
| `tooling/cleaning-lab/output/preview/` sample and stats files          | Stop producing |
| `tooling/cleaning-lab/settings.py` `ChunkingSettings`                  | Delete         |
| `tooling/cleaning-lab` README, DB_IMPORT, R2_UPLOAD preview references | Update         |

The cleaning lab ends at clean Markdown, the import manifest and the
provenance tables. It never splits and never embeds. Its README says so
already; this makes the code match.

The rule is enforced, not documented. The same change adds a test that fails
if `tooling/cleaning-lab` exports anything that splits text, and the
generated-state gate keeps the module registry honest. Two chunkers is how
the corpus and the preview drifted apart in the first place: the preview was
tuned to 900 tokens and heading boundaries while the index was built by a
4,096-character packer, and every measurement afterwards described the
packer, not the preview. Anyone who wants a second splitter adds it to
`packages/modules/src/retrieval/` behind the same identity contract, or does
not add it.

### 3.2 Algorithm

1. Parse the clean Markdown into segments on headings, keeping the full
   heading path and the source span.
2. Identify the SmPC section from the heading: `1`, `1.1`, `2`, `2.1`, …,
   `4.8`, `4.9`, `5`, `6`, `6.1`. A heading that carries a number wins over
   a keyword classifier.
3. Group **only within the same section key**. A group never spans two
   different section numbers. This is the fix for all 1,490 mixed chunks.
4. Pack paragraphs inside the group until the token budget. Budget is
   calibrated to the **BGE-M3 tokenizer**, not `cl100k_base`: the current
   tiktoken preview and the character window both misprice French and Arabic.
   Until the preview is re-counted with the real tokenizer, `chunk.ts` uses a
   conservative character estimate (2.4 Latin characters per token, 2 Arabic
   characters per token) derived from the tokenizer's p99 on this corpus.
5. `target_tokens = 800`, hard ceiling `1_024`, `overlap_tokens = 100`
   (12.5%), minimum `200` tokens. 800 is Anthropic's published starting
   point for the chunk sizes that produced their Contextual Retrieval
   numbers, and it sits inside the 512–1,024 window `AGENTS.md` requires.
   The minimum is not a blind parent-join: `balanceGroups` merges only
   consecutive subsections of the same top-level section and canonical code,
   up to the 800-token soft target, and never merges across a section
   boundary. Isolated small sections stay their own chunks.
6. A section above the budget splits at paragraph boundaries. Every part
   repeats its heading line at the start of `content`, so a later part is
   self-describing when retrieved on its own. That heading is source text, but
   on a later part it is a deliberate repeat, not part of one contiguous span;
   the contextual note is never inside `content`.
7. Tables: one table is one chunk while it fits. A split table repeats its
   header row. A row is never separated from its header.
8. Lists: a numbered list item is never separated from the list intro.
9. The ADR-reporting subsection is its own chunk with
   `section_code = adverse_effects` (or a dedicated
   `adverse_reaction_reporting` if the taxonomy is extended), and it keeps
   the contacts verbatim.
10. Identity: `chunk_uid = sha256(document_uid, structural section path,
    content)`. `CHUNK_IDENTITY_VERSION` is `chunk-identity-v2`, and
    `SECTION_TAXONOMY_VERSION` carries the new labels. `chunk_id` stays the
    citation key and is preserved through `retrieval_chunk_id_map`.
11. `section_mixed` already exists in the row. In v1 it was computed from the
    distinct section codes a window covers; in v2 `groupSegments` makes it
    structurally impossible (see the comment at
    `packages/modules/src/retrieval/chunk.ts:496`) and every row emits
    `sectionMixed: false`.

The 800-token budget is a starting point, not a finding. Phase 2 measures
512 / 800 / 1,024 on the frozen question set and the winner is written back
here with its trace. Chunk-size sweeps are cheap relative to a wrong chunker
and they interact with the reranker's window, so they are measured, not
argued.

### 3.3 Acceptance checks for the chunker itself

`packages/modules/tests/retrieval-chunk-characterization.test.ts` now
characterizes `chunk-identity-v2`: one canonical section per chunk, parts
bounded by the token budget, repeated table headers, and positional ids that
still renumber when an earlier section is inserted. It asserts the contract
retrieval now depends on; changing an expectation requires a new identity
version and a new baseline.

- Zero chunks contain two different top-level section numbers, and
  `section_mixed` is `false` on every row.
- No chunk exceeds the 1,024-token estimate; p95 ≤ 1,024; median between 400
  and 800. A BGE-M3 tokenizer recount must confirm the ceiling before a
  retrieval baseline is accepted.
- Every 4.8 ADR block is in a chunk whose `section_code` is
  `adverse_effects`/`adverse_reaction_reporting`.
- A table split across chunks repeats its header.
- Re-running ingestion on an unchanged corpus produces identical
  `chunk_uid` values.

#### Phase 1b preview

`bun run retrieval:chunks:preview -- --out <dir>` ran the production chunker
read-only over the 528 clean documents before any re-index. The chunker's
calibrated `estimateTokens` counted 20,397 chunks (14,734 fr / 5,663 en):
median 236, p95 625, max 966, zero above 1,024, zero mixed sections, zero chunks
spanning two numbered top-level sections, and 354 ADR-reporting chunks. The v1
chunker on the same corpus produced 7,245 chunks with median 1,065, 3,954 above
1,024 and 3,912 mixed. These are estimates, not a tokenizer recount:
`preview-chunks.ts` says to re-count with BGE-M3 before accepting the ceiling,
and no recount artifact is committed yet.

One check is not met as originally written. Step 5's 200-token minimum-join is
not implemented as a blind join: joining a small leaf section to its parent
re-creates a chunk that covers two sections. Instead `balanceGroups` merges
only consecutive subsections that share the same top-level section and
canonical code, up to the 800-token soft target, and never merges across a
section boundary. On the final corpus 1,590 of 20,332 chunks (7.8%) remain under
40 estimated tokens; they are isolated section facts rather than merge
failures. The preview numbers were corpus measurements before the DailyMed
heading fix and before any index. The final V2 corpus is now indexed in a
separate database and measured: candidate@50 72.00% (tied with V1-det),
evidence R@10 51.33% (V1-det 42.67%). See
[`benchmark.md`](./benchmark.md) §V2 and
[`data/v2/experiments/chunk-identity-v2/`](../packages/benchmark/data/v2/experiments/chunk-identity-v2/README.md).

A second gap is visible in the labels. 17.0% of v2 chunks carry
`section_code: "other"`, against 7.7% of v1 rows: 27.8% of DailyMed chunks,
because DailyMed numbers its label 8.x–17 while the taxonomy only maps the
SmPC scheme. The text is still retrievable, but a filter or a metadata prior on
the section code does nothing for a quarter of the English corpus. The
pre-existing classifier also labels `1.1 Dénomination commerciale, dosage et
forme pharmaceutique` as `dosage`, because `dosage` matches before
`denomination`, although the section holds the brand name. Extending and
correcting the taxonomy is Phase 2 work and must be measured like any other
ranking change.

## 4. Contextual retrieval, rebuilt on v2

The repo already implements Anthropic's Contextual Retrieval
(`packages/api/src/workers/retrieval/contextualize.ts`): a model-written note
of up to 3,000 characters (target 50–100 tokens) sits in
`retrieval_chunks.contextualized_content` ahead of the raw text, and that
concatenation is what the dense arm embeds and what the lexical arm indexes.
The published result on the same corpus, top-20 retrieval failure rate:

| Setup                                   | Failure rate |
| --------------------------------------- | ------------ |
| Embeddings + BM25                       | 5.7%         |
| Contextual embeddings                   | 3.7%         |
| Contextual embeddings + contextual BM25 | 2.9%         |
| … plus reranking                        | 1.9%         |

That is a 49% reduction from contextual embeddings alone, 67% once contextual
BM25 is added, and 5.7% → 1.9% with reranking on top, at fixed chunk
boundaries. The article is explicit that chunk boundaries were held constant
across those rows, which is why this plan fixes the chunker first and
re-measures contextual retrieval second. Improving both at once would leave
no attributable result.

This is not a new feature for this repo. The committed index is already
contextualized — `embed-input.jsonl` carries the notes — so the four-method
table in `docs/benchmark.md` is a _contextual_ hybrid baseline, not a plain
one. The work in this section is to rebuild the same mechanism on v2
boundaries, make the note auditable, and stop the note from inheriting a
wrong section label.

Cost is paid at ingest, not per query, and the article's mechanism for
making it affordable is prompt caching: the whole document goes into the
cached prefix and only the chunk varies. The repo's offline note pass buys
the same economics differently — the model never runs inside a request and
the pass is resumable by `context_key` — so no prompt-cache dependency is
introduced here.

What changes:

1. Notes are regenerated for the v2 chunks; v1 notes are deleted, not
   migrated, because a note describes a boundary that no longer exists.
2. The note prompt is domain-specific: document title, medicine, source,
   authority level, section path, language. It must state what the section
   is and what it covers, and it must not add facts, numbers or
   indications that are absent from the chunk.
3. `content` stays the citation surface — source text with the repeated
   heading line, never the note — and `contextualized_content` stays the
   indexed text. `ChunkDraft.contextNote` already exists in
   `packages/modules/src/retrieval/chunk.ts` but no column stores it — only
   `context_key` survives — so the note is currently unrecoverable without
   re-running the chunker. Add `context_note` and enforce
   `contextualized_content = context_note || '\n\n' || content` in code, so
   the index input is auditable and the citation surface is never the
   concatenation.
4. The note is written in the document language plus one English line, as
   today. Neither line is evidence, and both are excluded from citation.
5. The note must name what the chunk is _about_, not repeat it. A note that
   paraphrases the chunk adds tokens without adding retrievability, and on a
   corpus with 20.6% section-mislabelled chunks a wrong note is worse than
   no note. The v2 note pass therefore also asserts that the note's section
   phrase agrees with `section_code`.
6. Retrieval depth stays at the article's top-20 shape only if it measures
   better; today the system fuses and reranks 50, and Section 5 tests that
   rather than assuming it.
7. Re-embed only chunks whose `content_hash` changed; delete chunks for
   removed documents. The note is part of the embed input, so a note rewrite
   changes `content_hash` and forces the re-embed while `chunk_uid` stays
   stable.

## 5. Ranking, because it is the actual bottleneck

Candidate recall is 81.0% and top-10 is 64.67%. Most of the loss happens
after the candidate set exists.

1. Rerank depth: today 50 fused → 50 reranked. Test 50 → 20, 100 → 50 and
   100 → 20 with the same reranker, cheapest first. The reranker is 2,112 ms
   of the 2,249 ms query latency, so double depth roughly doubles the
   dominant cost. A shallower rerank may also be the better one: at 50 the
   reranker sees near-duplicate siblings of the same source and reorders them.
   Ship only if R@10 moves and the latency is acceptable.
2. Keep RRF `k = 60`, weights `1/1/1`, as the baseline. Weight changes are a
   separate experiment.
3. Query variants stay off by default; the measured Arabic regression
   (0.342 → 0.193 MRR) is the reason.
4. Do not tune the reranker against the 50-question set repeatedly. Any
   change that is selected on the same set it is measured on is reported as
   optimistic, not as a gain.
5. **Small-to-big, measured separately.** Match on the child chunk, hand the
   generator the parent section (up to 2,000 tokens) with the child's span
   highlighted. This is the one technique that resolves the real tension here
   — small chunks retrieve better, large context answers better — without
   enlarging the embedding. It changes composition, not retrieval, so it is
   gated on answer correctness and citation correctness, not on R@10. It ships
   only if citation spans still resolve to the child and generation improves
   on the held-out set.
6. **The full pipeline must beat its own strongest arm.** On the frozen set,
   dense-only scores 64.67% R@10 and dense-only is _not_ beaten by the full
   hybrid + rerank path (62.67%); RAG-graph ties it at 64.67%. Eleven of 61
   references are rerank-losses. A pipeline that removes the arm's own winner
   is not a pipeline, it is a tax. Test, in order: (a) rerank depth 20 instead
   of 50, so the reranker sees fewer near-duplicate siblings; (b) pin the
   fused top-1 through the reranker; (c) reranker model or prompt variant.
   The bar is beating dense-only on the same questions with a paired interval
   that excludes zero, not merely beating the current RAG cell.

## 6. Arabic and multilingual

Order matters: normalisation is cheap and measured, corpus growth is
expensive and needs source review.

### 6.1 Lexical normalisation (index and query, identical function)

1. Unicode NFKC first; it folds Arabic presentation forms from PDFs.
2. Strip tashkeel, tatweel and bidi/zero-width marks.
3. Unify `أ إ آ ٱ → ا`; map `ى → ي`.
4. Arabic-Indic digits `٠-٩` and `۰-۹` → ASCII.
5. `ة → ه` only for the lexical field, never for the dense field.
6. Store `content` raw; store `content_norm` for the lexical index.

Two-tier preprocessing, as in the QIAS 2025 pipeline: full preprocessing
(stopwords, light stemming, clitics `و/ال/ب`) for BM25, light preprocessing
for dense and for the cross-encoder.

Measured precedent: normalisation alone moved Arabic average precision
.194 → .238; light stemming on top reached .376 (Larkey et al., SIGIR 2002).
Those are 2002 keyword-retrieval numbers, not dense numbers; the plan
measures the effect here rather than importing it.

### 6.2 Query aliases

A curated, versioned alias table maps an Arabic query term to the Latin
brand/INN tokens the corpus actually contains (for example an Arabic brand
name to `DOLIPRANE`). It is a query expansion, not index content, so it
cannot fabricate evidence. It is reviewed like the golden set.

This is the cheap fix for the 5/10 Arabic questions that return zero sparse
candidates, and it does not need a single new document.

### 6.3 Graph aliases

`MedicineGroup` and `MedicinalProduct` already carry `aliases`
(`registry-graph.ts`). Add Arabic aliases only when they come from an
authentic Arabic source; label them with their source. Extracted aliases
stay behind the population approval gate. The graph bridge normalises query
terms with the same Arabic function before matching.

No new graph algorithm is added. The graph still resolves terms to
dossiers; it does not summarise a corpus.

### 6.4 Arabic documents

The only real fix for the 3/10 Arabic arm-misses is Arabic text in the
corpus. Today there is none: `ANPP_SITE` is registered as `fr/ar` but is
still `pending` and was never collected. Ingesting it requires a source
review first, then a re-ingest, then new gold labels. Machine-translating
the French corpus is not an option: it would create a second, unverified
copy of clinical claims.

## 7. Benchmarks designed to survive review

### 7.1 Sets

| Set                    | Size           | Purpose                                             |
| ---------------------- | -------------- | --------------------------------------------------- |
| Frozen four-method set | 50             | The published reference; never edited               |
| Retrieval v2 set       | 50 new         | Held out from any tuning, same construction rules   |
| Arabic set             | +20 (30 total) | n=10 is too small; one question is 10 pp            |
| Contact/ADR set        | 10             | "How do I report a suspected reaction?" and friends |
| Identifier set         | 10             | Dosage strings, codes, lot numbers                  |
| Abstention set         | 10             | Questions the corpus cannot answer                  |
| Authorization set      | 10             | Cross-tenant and out-of-scope attempts              |

Every row is labelled by a human with the chunk ids that answer it, and
reviewed by a second person. Labels change in a pull request, never
silently. The frozen 50 keeps its existing exact-chunk labels because it is
the published reference; every new set uses equivalence-class labels — all
chunks that answer the question, including duplicate-source siblings — so
ranking can be scored without the duplicate-source artifact that makes the
reranker look worse than it is.

### 7.2 Migrating the labels across chunk ids

Re-chunking invalidates every exact-chunk gold label, and pretending otherwise
is how a chunker change gets reported as an accuracy drop. The rule:

1. The V1 trace and `docs/benchmark.md` stay exactly as published. They
   describe a corpus that existed and a number that was measured on it. They
   are not edited to match v2.
2. Each v1 gold `chunk_id` is mapped to every v2 chunk whose source span
   overlaps it. A label becomes one-to-many, and all mapped chunks count as
   gold. This is the same equivalence rule that `retrieval-failures.md`
   already asks for in the label audit.
3. A label that maps to no v2 chunk is recorded as a migration loss and
   listed in the phase report; it is not silently dropped and it is not
   counted as a retrieval miss.
4. New labels are added only by hand, with the chunk id read from the v2
   index, and reviewed in the same pull request.
5. Coverage is reported: what fraction of v1 references survived the
   migration, per question and per language.

Without this, Phase 2 cannot distinguish "the chunker got better" from "the
labels stopped matching".

### 7.3 Metrics

- Retrieval: R@1/5/10, MRR, nDCG@10, candidate@50, pool-aware candidate
  recall, per language.
- Ranking: rerank-loss and fusion-loss counts from `retrieval:diagnose`.
- Generation: faithfulness, answer correctness, citation correctness,
  citation completeness, abstention correctness.
- Every delta with a paired bootstrap 95% interval, 1,000 resamples, same
  question set.

### 7.4 Decision rule

Ship a stage only when all of the following hold:

1. The primary metric moves by at least +3 pp, or MRR by at least +0.03.
2. The paired 95% interval excludes zero.
3. No language regresses by more than the measured run-to-run spread.
4. Citation correctness stays at 100% by construction (code-validated ids).
5. Abstention does not get worse.

Otherwise the stage stays behind its flag and the result is recorded as a
negative finding.

## 8. Order of work

Each phase is a separate pull request, measured on its own.

| Phase | Work                                                                            | Gate                                                                                                      |
| ----- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1     | Delete the preview chunker; implement chunker v2; re-ingest; regenerate notes   | Chunker acceptance checks in 3.3; no retrieval metric yet                                                 |
| 2     | Migrate the gold labels by span overlap; baseline the v2 index on the frozen 50 | Record the new reference and the migration coverage; do not compare to v1 as if the corpus were unchanged |
| 3     | Arabic normalisation + alias table                                              | Arabic R@10 up, FR/EN flat, interval excludes zero                                                        |
| 4     | Rerank depth experiment                                                         | R@10 up; latency reported                                                                                 |
| 5     | Contact/ADR and identifier question sets                                        | Correct answers and citations on the new sets                                                             |
| 6     | Arabic source ingestion (`ANPP_SITE` ar)                                        | Source review approved; gold extended                                                                     |
| 7     | Small-to-big composition                                                        | Answer and citation correctness up on the held-out set; R@10 unchanged by construction                    |
| 8     | Judge-based generation metrics                                                  | Nightly trend, not a merge gate                                                                           |

Phase 1 is deliberately first because every later measurement on the current
corpus measures the chunker's defect as much as the change under test.

Phase status (2026-12-08): phase 1 is complete — the V2 corpus is 20,332 chunks
and is indexed in `pharmeazor_v2`. Phase 2 is complete for the retrieval
baseline: the label-group gold is committed and the frozen 50 questions were
run on V1-model, V1-det, V2-det, and V2-model. V2-model was measured on
2026-12-08 (43.00% evidence@10, 65.33% candidate@50, 925 ms p50), below
V1-model; the note profile remains the open contextualization cell, so the
phase-2 baseline is recorded with deterministic notes on both sides rather
than as a final V2 number.

## 9. Reporting, per phase

Every phase writes down the same five things, in the same change as the code:

1. A config snapshot: chunker identity version, taxonomy version, embedding
   model and version, reranker model and version, fusion policy, seed,
   timestamp.
2. The trace, under `packages/benchmark/data/v2/experiments/`, with the
   config label in the filename.
3. A before/after table on the same question set, with the paired interval.
4. `docs/benchmark.md` for numbers, `docs/RETRIEVAL.md` for the decision,
   `docs/retrieval-failures.md` for what still fails and why.
5. Any phase that is rolled back is reported as a negative finding with its
   numbers. A silently abandoned experiment is indistinguishable from one
   that was never tried.

## 10. What could make this plan wrong

Written down before the work, so a failed phase is a known risk rather than a
surprise.

1. **The migrated labels may over-count.** Mapping a v1 reference to every
   overlapping v2 chunk can turn one answer into five near-duplicates and
   inflate recall. Mitigation: report overlap coverage twice — "any overlap"
   and "majority overlap" — and score the majority-overlap mapping as
   primary.
2. **800 tokens may not transfer.** Anthropic measured their corpus; this one
   is SmPC sections with dense tables and long contraindication lists. The
   Phase 2 sweep is the answer; the citation is not.
3. **Arabic normalisation may show nothing.** If the Arabic questions fail at
   the arm level because the corpus has no Arabic text, a better lexical
   normaliser has nothing to match. Phase 3 would then fail its gate
   correctly, and Phase 6 stays the real fix.
4. **Small-to-big can blow the context budget and hide the citation.** It
   ships only with span-resolved citations and only on the held-out set.
5. **Re-chunking may make the 50-question set stop being diagnostic.** A
   different chunk distribution changes which failures are even possible.
   That is why the held-out v2 set exists and why the frozen set is not
   edited.
6. **The reranker may be the wrong tool at any depth.** If no depth beats
   dense-only, the honest conclusion is that this cross-encoder is losing to
   the embedding model on this corpus, and the plan says so instead of
   shipping a regression with a nicer name.

## 11. Rollback

The intended policy is a table swap: the v2 index is built into new tables and
swapped, never mutated in place. That swap is not implemented or verified in
this checkout; `retrieval:ingest --rebuild` is destructive and in place (see
`docs/RETRIEVAL.md` §Embedding-space changes and `--rebuild`). The v1 tables
and the frozen 50-question trace stay until v2 has a recorded baseline. A
failed phase leaves the previous index serving only when no in-place rebuild
has run.

## 12. Non-goals

- No GraphRAG, community summaries, or LLM-written Cypher.
- No machine-translated chunks counted as evidence.
- No new vector store, retrieval framework, or top-level retrieval package.
- No absolute accuracy target invented before a baseline exists.
- No enabling a stage by default because it sounds better.

## 13. Open decisions

1. Whether the ADR block gets its own `section_code` or stays under
   `adverse_effects`.
2. Whether the 50 frozen questions remain the only published four-method
   table, or a v2 table is published beside it.
3. Who reviews the Arabic alias table and the Arabic source collection.
4. Whether Phase 1 ships as one pull request or as two: the deletion first
   (no index change, trivially revertible), then the chunker. Splitting keeps
   the diff reviewable, at the cost of one extra merge.
