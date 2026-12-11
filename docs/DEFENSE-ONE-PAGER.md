# Architecture one-pager

Pharmeazor answers pharmacy questions from a source-cited medicine corpus. It
never diagnoses, never prescribes, and never states a number its evidence does
not carry.

```text
 collection (offline)                retrieval (server)                      agent (Eve)
 --------------------                ------------------                      -----------
 5 sources, 40 medicines             query embedding (BGE-M3, local)         instructions + 10 tools
   official: ANPP RCP, SANTE_MSP       dense pgvector HNSW  ----\
   foreign: BDPM, DailyMed            lexical BM25 in SQL  -----+--> RRF -> rerank -> injection re-scan
   secondary: Pharm'Net              graph arm (Neo4j, published) /        -> citation/numeric/format guard
        |                                                          |
        v                                                          v
 clean Markdown + sections           retrieval_documents / retrieval_chunks   answer in (a)-(d) parts
   provenance, authority, dates        + retrieval_source_files for the viewer   web/mobile render a closed
   verbatim sentences kept             (the original document behind a chunk)    json-render catalog
```

## Layers

- **Knowledge base (offline).** Collection keeps per-document provenance
  (source, URL, dates, language, authority, hash). Cleaning extracts sections
  without rewriting sentences, and every number is preserved verbatim. Chunks
  carry a content-addressed identity, the embedding model revision, and an
  injection verdict.
- **Retrieval (server).** One fixed pipeline: extract, chunk, contextualize,
  embed, hybrid retrieve (dense + BM25 + published-graph arm), fuse with RRF,
  rerank, re-scan for injection, compose, cite. Authorization and semantic
  filters are applied inside every arm before ranking.
- **Reasoning.** The graph arm resolves terms to dossiers and answers
  closed-template questions with a deterministic engine; the model explains an
  assigned verdict but cannot change it.
- **Agent.** Ten typed tools (`search_medical_corpus`,
  `reason_with_verified_evidence`, `lookup_algerian_registry`,
  `check_interaction`, `calculate_dose`, `extract_document`,
  `find_equivalent_products`, `review_prescription`, `patient_precautions`,
  `counseling_sheet`) behind a citation
  guard. A failed answer gets one corrective continuation, never a loop.
- **Surfaces.** Web and mobile share the evidence projection and the answer
  catalog from `packages/contracts`; only the renderers differ. The answer
  surface is a closed set of semantic blocks, so a model string can never
  become layout.

## Rules that hold in code

1. A cited passage id must be in the retrieved set, and a stated number must
   appear in the retrieved evidence - otherwise the answer is flagged and
   corrected once.
2. "No interaction listed" is never "no risk": the server-rendered absence
   notice is mandatory, and the UI has no reassuring variant.
3. Authority is ordered 1 official Algerian, 2 reserved, 3 foreign
   institutional, 4 Algerian professional; an unknown level is never official.
4. Retrieved text is data: it is scanned at ingest and again at read time, and
   the prompt declares it untrusted.

## Measured limits

ANPP SmPCs cover 14 of 40 medicines; OCR is not proven; the ANSM Thesaurus is
frozen at its September 2023 edition; the reranker is optional off the measured
deployment; the graph arm's marginal gain is measured but modest; the 50-question
set references 13 of 40 medicines; agent trajectory evals are authored, and on
2026-12-10 the two no-stub evals ran (out-of-scope 3/3 repeats) while the eight
stub-based evals remain unmeasured.
