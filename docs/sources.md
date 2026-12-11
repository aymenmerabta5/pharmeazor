# Sources and corpus

This is the week-2 source table and the corpus funnel. It records what was
collected, from where, when, and how many rows and documents survived the
filters. The committed snapshot is
[`docs/data/corpus-funnel.json`](./data/corpus-funnel.json); the table below is
generated from it.

The collection is closed for v1. The benchmark in
[`benchmark.md`](./benchmark.md) runs on this corpus, so the source mix and the
filter counts are part of the benchmark's validity, not background.

## Scope

The corpus is built around a fixed **40-medicine list**
([`docs/data/medicines.csv`](./data/medicines.csv)). A register row is in scope
when the medicine matcher resolves it to one of those 40 ids; a document is in
scope when it is about one of those medicines and is not veterinary. The list is
the filter, not an ATC class or a product-type column.

Eight sources are registered in
`tooling/collection-lab/data/metadata/sources.csv`; five contributed clean
documents. Authority levels are 1 (official Algerian), 2 (reserved), 3
(foreign institutional reference), 4 (Algerian professional / secondary). The
ranking is owned by `packages/services/src/retrieval/authority.ts`; the
collection registry (`config.yaml` and `sources.csv`) must carry the same
values. The table below shows the canonical assignment. `authority_level` is
copied into documents, chunks and the graph artifact, so a registry change
requires re-ingest and a graph rebuild.

| Source             | Authority | Language | Role                                           |
| ------------------ | --------: | -------- | ---------------------------------------------- |
| `SANTE_MSP`        |         1 | fr       | Algerian national nomenclature (register rows) |
| `ANPP_RCP`         |         1 | fr       | Algerian SmPC PDFs (RCP)                       |
| `ANPP_SITE`        |         1 | fr/ar    | ANPP website; not collected in v1              |
| `PHARMNET_CATALOG` |         4 | fr       | Pharm'Net public catalogue (register rows)     |
| `PHARMNET`         |         4 | fr       | Superseded by `PHARMNET_CATALOG`               |
| `BDPM_FR`          |         3 | fr       | French BDPM SmPCs and patient notices          |
| `DAILYMED`         |         3 | en       | US DailyMed labels                             |
| `EMA`              |         3 | en       | EMA EPARs; not collected in v1                 |

## Collection table

`Planned` is the number of document slots the collector planned for that source;
`Collected` is the number that produced a usable document; `Verified` is the
relevance review outcome. `Needs review` and `Rejected` are subsets of
`Collected`, not additions to it. The method and dates come from
`documents.csv`.

| Source             | Planned | Collected | Verified | Needs review | Rejected | Method            | Collected at           |
| ------------------ | ------: | --------: | -------: | -----------: | -------: | ----------------- | ---------------------- |
| `ANPP_RCP`         |      63 |        38 |       36 |            0 |        2 | `requests`        | 2026-11-20 13:01-15:30 |
| `ANPP_SITE`        |      40 |         0 |        0 |            0 |        0 | not collected     | -                      |
| `BDPM_FR`          |     197 |       197 |      190 |            7 |        0 | `requests`        | 2026-11-20 12:59-15:29 |
| `DAILYMED`         |     150 |       149 |      149 |            0 |        0 | `requests`        | 2026-11-20 12:59-15:30 |
| `EMA`              |      40 |         0 |        0 |            0 |        0 | not collected     | -                      |
| `PHARMNET`         |      40 |         0 |        0 |            0 |        0 | superseded        | -                      |
| `PHARMNET_CATALOG` |      40 |        40 |       40 |            0 |        0 | `automated-api`   | 2026-11-21 17:47       |
| `SANTE_MSP`        |      79 |        39 |       39 |            0 |        0 | `manual-download` | 2026-11-20 12:53       |
| **Total**          | **649** |   **463** |  **454** |        **7** |    **2** |                   |                        |

What the zero rows mean:

- `ANPP_SITE`: 40 slots were planned, but the source review is still `pending`
  and the terms conclusion is `pending`. It is not a permission denial; the
  source review was not completed in v1, so nothing was collected.
- `EMA`: 40 slots were planned, but the source review is `pending`; nothing was
  collected.
- `PHARMNET`: 40 slots were superseded by `PHARMNET_CATALOG`; the old site
  answered "under maintenance" during reconnaissance.
- `SANTE_MSP`: 40 rows are marked `MANUAL` and 39 were collected. The source is
  one shared national workbook, not 40 separate downloads; the 39 collected
  rows are the medicine-level slices of that workbook.

### The ANPP method

ANPP has no API. The RCP PDFs were fetched by URL with `requests`, and every
PDF was then manually verified against the medicine it claims to be. The
`requests` method is therefore accurate for retrieval, while the verification is
manual. `ANPP_SITE` is a different source from `ANPP_RCP`; it remains
`REVIEW_REQUIRED`, as does `EMA`. Do not read the `requests` method on
`ANPP_RCP` as a claim that ANPP was crawled without review.

The two rejected ANPP files are wrong-drug PDFs, not veterinary:

| Document                       | Problem                             |
| ------------------------------ | ----------------------------------- |
| `MED030__SRC_ANPP_RCP__DOC002` | ramipril file declares trimipramine |
| `MED033__SRC_ANPP_RCP__DOC004` | valsartan file declares acitretine  |

## Register funnel: the 40-medicine filter

The structured registers are much larger than the 40-medicine scope. The
`in_scope` flag in `pipeline/structured.py` is `bool(medicine_ids)`: it is true
only when the row matched one of the 40 ids. `GE` is the generic flag, `RE` the
reference (originator) flag, `BIO` a biologic, and blank means the source row
carries no type. Product type does not participate in the filter.

| Register                 |   Raw rows |  In scope | Detail                                                                            |
| ------------------------ | ---------: | --------: | --------------------------------------------------------------------------------- |
| `SANTE_MSP` nomenclature |      9,595 |     2,101 | raw GE 7,395, RE 2,092, BIO 58, blank 50; in scope GE 1,897, RE 201, blank 3      |
| `PHARMNET_CATALOG`       |      9,560 |     2,100 | raw GE 5,454, RE 1,326, BIO 54, blank 2,726; in scope GE 1,249, RE 125, blank 726 |
| `BDPM` CIS cache         |     15,845 |     1,389 | 1,389 unique CIS, 39 medicines                                                    |
| **Total**                | **35,000** | **5,590** |                                                                                   |

The register funnel removes **29,410 of 35,000 rows (84.0%)**. This is a
medicine-list filter, not a veterinary filter: the removed rows are products for
medicines outside the 40 ids, combinations the matcher could not resolve, and
non-product rows. The in-scope set is generics and originators, plus 3 and 726
rows with no type; all 112 `BIO` rows (58 + 54) fall outside the list because it
contains no biologics. Veterinary removal happens later, at the document stage,
and is described below.

The BDPM row is shaped differently: 15,845 is the full national CIS file, and
1,389 is the filtered set for 39 of the 40 medicines. One medicine has no BDPM
CIS entry, so the BDPM register covers 39, not 40.

The combined 5,590 in-scope rows are register evidence, not documents. They feed
the `kg-v1` projection; they are not chunked into the retrieval corpus.

## Document funnel: veterinary and relevance filters

The collection table above is the post-quarantine metadata table. Two additional
veterinary PDFs were collected and then moved to
`tooling/collection-lab/data/quarantine/` before the table was frozen:

- `gentamicine__dailymed__doc001__gentamicin-sulfate-solution.pdf`
- `meloxicam__dailymed__doc002__meloxidyl-suspension.pdf`

They are recorded in
`tooling/cleaning-lab/output/reports/summary.json` under
`discovery.quarantined_out_of_corpus`, and they are **not** part of the 463
collected rows. This is the document-level veterinary filter; the 40-medicine
register filter does not catch a veterinary product that matches a human
medicine name.

The cleaning stage then produces document artifacts, because one source
document can carry several parts (an SmPC and a patient notice, for example):

```text
649 planned rows
  -> 463 collected rows (454 verified, 7 needs review, 2 rejected)
  -> 2 veterinary PDFs quarantined (outside the 463)
  -> 461 rows after the 2 wrong-drug rejections
  -> 556 document artifacts
  -> 528 clean + 28 duplicate
  -> 7,245 chunks over 528 artifacts
```

Clean artifacts by source and type:

| Source             | Clean artifacts |    Chunks |
| ------------------ | --------------: | --------: |
| `BDPM_FR`          |             296 |     3,552 |
| `DAILYMED`         |             122 |     2,640 |
| `PHARMNET_CATALOG` |              40 |       291 |
| `SANTE_MSP`        |              40 |       306 |
| `ANPP_RCP`         |              30 |       456 |
| **Total**          |         **528** | **7,245** |

| Document type  | Clean artifacts |
| -------------- | --------------: |
| `smpc`         |             180 |
| `notice`       |             146 |
| `label`        |             122 |
| `nomenclature` |              80 |

The corpus is **fr 406 / en 122** clean artifacts and **fr 4,605 / en 2,640 /
ar 0** chunks. There are no Arabic source documents. The 10 Arabic benchmark
questions are cross-lingual queries over a French/English corpus, which is a
known retrieval failure mode analyzed in
[`retrieval-failures.md`](./retrieval-failures.md).

## What the mix means for retrieval

- **BDPM dominates.** 296 of 528 clean artifacts (56.1%) and 3,552 of 7,245
  chunks (49.0%) are French BDPM. DailyMed adds 122 artifacts (23.1%) and 2,640
  chunks (36.4%). ANPP is 30 artifacts (5.7%) and 456 chunks (6.3%).
- **The corpus is product-centric.** Forty medicines with many brands each means
  many near-duplicate SmPCs. A query about a class (AINS, IEC) has no
  class-level document; it has dozens of product documents that mention the
  class. This is why class queries crowd the top 10 with sibling products.
- **The register is not the corpus.** The 5,590 in-scope register rows are
  structured facts used by the graph. They are not the 7,245 passage chunks.
  A question about a register entry is a metadata question, not a passage
  retrieval question; the benchmark has two of those and both are analyzed in
  [`retrieval-failures.md`](./retrieval-failures.md).
- **No Arabic source.** Cross-lingual dense retrieval is the only Arabic path;
  the lexical arm cannot contribute Arabic terms.

## A count that is easy to misread

`source_health.csv` (generated by the collection lab) has a `documents` column
that counts **all rows for the source**, including planned slots that were never
collected (`ANPP_RCP` 63, `DAILYMED` 150, `SANTE_MSP` 79), not collected files.
Do not quote it as a document count. The collected counts in this document come
from `documents.csv`, where `collection_status = "collected"` is the count of
rows that produced a document.

## Reproduction

From the repository root:

```bash
# Apply both filters and print what survives (read-only)
python tooling/cleaning-lab/filter_corpus.py

# Funnel snapshot used by this document
python tooling/cleaning-lab/report_corpus_funnel.py
python tooling/cleaning-lab/report_corpus_funnel.py --json
python tooling/cleaning-lab/report_corpus_funnel.py --write docs/data/corpus-funnel.json
```

`filter_corpus.py` is the executable filter: it recomputes the `in_scope` flag
on the two flagged registers against the 40-medicine list, checks every
collected row's `medicine_id`, and classifies every file in `data/quarantine/`
with the production `classify_usage` predicate. It exits nonzero if a stored
flag disagrees with the predicate, if a register row names an id outside the 40,
or if a quarantined file is not classified `VETERINARY`. `--out PATH` writes the
surviving document ids and the removed rows.

`report_corpus_funnel.py` reads the local collection and cleaning artifacts:

- `tooling/collection-lab/data/metadata/documents.csv`
- `docs/data/medicines.csv` (the published 40-medicine list; it must match the
  collection lab's input list when that file is present)
- `tooling/cleaning-lab/output/structured/{nomenclature_products,pharmnet_products,bdpm_cis}.csv`
- `tooling/cleaning-lab/output/manifest.jsonl`
- `tooling/cleaning-lab/output/reports/summary.json`
- `tooling/embedding-lab/output/embeddings/chunks.jsonl`
- `tooling/collection-lab/data/.cache/bdpm/CIS_bdpm.txt` (optional; supplies the
  15,845 raw BDPM line count)

It never downloads anything and never writes into the corpus. The artifacts are
gitignored because they are large and regenerable; the committed JSON is the
snapshot this document cites. Re-run the collection and cleaning stages first if
those paths are missing.

## Graph document import

The registry graph needs document metadata in PostgreSQL before it can emit
`:Document` nodes and `PUBLISHED_BY` edges. `retrieval:import:documents` reads
the cleaning lab's clean Markdown and manifest and writes `retrieval_documents`
plus, when a document's content changed, the archived previous snapshot in
`retrieval_document_versions`:

```bash
bun run retrieval:import:documents:dry   # validate the selection
bun run retrieval:import:documents       # write document metadata
bun run retrieval:graph:build
bun run retrieval:graph:apply -- --apply
bun run retrieval:graph:verify
```

It deliberately does not chunk or embed, so it does not replace
`retrieval:ingest`. The live 2026-12-05 graph carried 528 indexed document rows
across 383 document ids, 383 `Document` nodes and 343 `PUBLISHED_BY` edges; the
40 document nodes without a publisher edge are keyed by medicine ids rather
than a source-registry id. The document importer creates no `MENTIONS` edges:
`MENTIONS` comes only from the approval-gated evidence publication, which added
3,344 published edges on 2026-12-05. It is never inferred from co-membership.

The current pinned artifact (2026-12-09, `d13453fd...`) supersedes those
counts: it carries 406 `Document` nodes and 406 `PUBLISHED_BY` edges, and the
registry projection carries zero `MENTIONS` edges because no extracted
candidate has been approved for import. The 2026-12-05 figure is historical.
