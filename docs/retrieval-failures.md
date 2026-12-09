# Retrieval failures

> **Scope.** This analysis is pinned to the committed V1 trace
> (`packages/benchmark/data/v1/retrieval-trace.jsonl`), which is the CI gate
> fixture. The trace was regenerated on 2026-12-04 with the dense arm's
> `hnsw.ef_search` fix, so its missing set is the one the gate scores. Under the
> current defaults (graph on, dedupe on) the separate V2 measurement leaves 12
> of 61 exact references and 12 of 61 evidence clusters outside candidate@50,
> across 11 questions: 9 clusters are arm misses and 3 were returned by an arm
> but dropped by fusion. Those numbers are in
> [`benchmark.md`](./benchmark.md) §V2 and §"Where the gold is lost". The
> per-question causes below still describe the same structural problems
> (section taxonomy, Arabic coverage, class queries, mirrored sources).

**Fate terms used above.** An _arm miss_ means no dense, lexical, or graph list
returned any chunk of the cluster. A _fusion loss_ means at least one arm
returned it, but it fell outside the fused pool. A _rerank loss_ means it
reached the pool but the cross-encoder placed it below the top 10. _Found_
means it reached the reranked top 10. A cluster counts once even when it has
several mirrored chunks; its best-ranked chunk decides the fate.

The V1 count and the V2 count are not the same measurement. V1 has **13 missing
exact references** (`13/61`) because it matches one labelled id per reference
and counts a mirrored copy as a miss. V2 collapses mirrored chunks into
evidence clusters and re-measures the current pipeline, so it reports **12
missing clusters across 11 questions**. V2 is not an improvement over V1; it is
a different denominator on a different trace.

The benchmark's fused candidate list reaches **80.33% Candidate@50 macro** and
**78.69% micro** (`48/61` references). That leaves **13 of 61 gold references
missing before the reranker**, across **12 of 50 questions**: 8 questions lose
every reference, 4 lose some. By language: 5 French, 4 Arabic, 3 English.

This document examines all 12. The short version:

- **4 questions (5 of the 13 references) are arm misses**: the right section or
  product is absent from the candidate list (`Q-CAW-008`, `Q-GMK-007`,
  `Q-TOS-008`, `Q-GMK-003`).
- **8 questions (8 of the 13 references) are label, overlap,
  class-representative, or metadata artifacts**: an equivalent chunk is already
  in the candidate list, but the exact gold chunk is not. The benchmark's
  exact-chunk recall understates the evidence that reached the reranker.

The 2026-12-06 Arabic experiment changed the attribution of three of the four
arm misses. On the same index, a hand-written French translation recovers
`Q-CAW-008` at candidate rank 1 and `Q-TOS-008` at rank 1 after reranking; an
English translation recovers `Q-GMK-007` at rank 1. Those three are
query-language failures, not corpus gaps: the passages are in the index and the
retriever can return them, but an Arabic query does not reach them. `Q-TOS-009`
is missed by every arm and remains a metadata/register question. The numbers in
the tables below were recorded with the Arabic query and are unchanged; the
translation result is recorded in
[`benchmark.md`](./benchmark.md) §Arabic query translation and
[`data/v2/experiments/arabic-multilingual/`](../packages/benchmark/data/v2/experiments/arabic-multilingual/README.md).

- **The reranker lowers equal-depth Recall@10** (`0.6467 -> 0.6167`) while
  raising Recall@1 (`0.1500 -> 0.2267`), MRR (`0.3269 -> 0.4100`) and nDCG@10
  (`0.3830 -> 0.4377`). At 12 passages, 1 question improves, 3 degrade, 46 are
  unchanged. The three degradations are exact-chunk/duplicate-source artifacts;
  the evidence is still in the 12 returned passages. The teacher's
  `64.7% -> 61.7%` is the equal-depth Recall@10 pair. The reported nDCG drop was
  an artifact of the old nDCG implementation; see "The reranker claim" below.

Reproduce the table:

```bash
python packages/benchmark/scripts/retrieval_failures.py
python packages/benchmark/scripts/retrieval_failures.py --json
```

The trace is committed, so this needs no Postgres, no TEI, and no Groq key.

## What is being measured

- **Candidate@50** is the fused RRF list before the reranker. A reference missing
  at 50 cannot be recovered by any reranker ordering. This is the ceiling.
- **Fusion@12** is the same 12 chunks ordered by the recorded RRF score. It is
  the `rag` arm's return, not the 50-candidate diagnostic list, but the reranker
  still selected which 12 chunks these are.
- **Rerank@12** is the cross-encoder order returned by the current pipeline. The
  benchmark's R@10 uses the first 10 of those 12.
- **Exact-chunk matching** is the benchmark rule: a reference counts only if the
  exact `chunk_id` is in the top `k`. The chunker creates overlapping chunks and
  the corpus has near-duplicate sources, so an equivalent passage under a
  different id does not count. This is conservative and is the main reason the
  numbers below look worse than the evidence.
- **Macro vs micro**: the 80.33% headline is the mean of per-question recall
  fractions. The 21.31% miss rate is `13/61` references. Both describe the same
  13 misses.

## The 12 failures

`Gold ranks` are `candidate@50 / fusion@12 / rerank@12`; `-` means the
reference is absent from that list. Multiple ranks are listed in gold order.

| Question    | Lang | Category          | Refs | Missing | Gold ranks                              | Cause                                                         |
| ----------- | ---- | ----------------- | ---: | ------: | --------------------------------------- | ------------------------------------------------------------- |
| `Q-CAW-008` | ar   | Contraindications |    1 |       1 | `- / - / -`                             | Arabic + section: right product, wrong section                |
| `Q-GMK-007` | ar   | General knowledge |    1 |       1 | `- / - / -`                             | Arabic + section: `indications` instead of `pharmacology`     |
| `Q-TOS-008` | ar   | Trap              |    1 |       1 | `- / - / -`                             | Arabic product miss: no paracetamol dossier                   |
| `Q-TOS-009` | ar   | Trap              |    1 |       1 | `- / - / -`                             | Metadata/register question; any register row is equivalent    |
| `Q-CAW-006` | en   | Contraindications |    1 |       1 | `- / - / -`                             | Overlap: the same 4.3 text is `#1` at 36 / 3                  |
| `Q-CAW-007` | en   | Contraindications |    2 |       1 | `- / - / -`; `1 / 1 / 6`                | Class label + source redundancy; DailyMed pregnancy retrieved |
| `Q-TOS-007` | en   | Trap              |    1 |       1 | `- / - / -`                             | Metadata/register question; any register row is equivalent    |
| `Q-CAW-002` | fr   | Contraindications |    1 |       1 | `- / - / -`                             | Class question; other ACE inhibitor 4.3 chunks in top 10      |
| `Q-GMK-003` | fr   | General knowledge |    2 |       2 | `- / - / -`; `- / - / -`                | Class/abbreviation: AINS definition and risks absent          |
| `Q-GMK-001` | fr   | General knowledge |    2 |       1 | `23 / 11 / 12`; `- / - / -`             | Near-duplicate crowding + generated-header label              |
| `Q-MID-001` | fr   | Identification    |    2 |       1 | `1 / 1 / 11`; `- / - / -`               | Brand/source redundancy + two-fact question                   |
| `Q-TOS-001` | fr   | Trap              |    3 |       1 | `17 / 6 / 1`; `- / - / -`; `26 / - / -` | Packed section + overlap: overdose text is `#3` at 26         |

## Nine cases in detail

### 1. `Q-CAW-008` - Arabic ibuprofen contraindications

Question (translated): "What are the absolute contraindications of ibuprofen?"

Gold: `MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0`, the ibuprofen SmPC
chunk that contains 4.1 and 4.3. The fused top 10 is dominated by `MED029`
(perindopril) `indications` chunks, a different medicine, plus three `MED002`
chunks. The candidate list does contain 20 `MED002` chunks overall, but the
`DOC001` chunks that carry 4.3 are not among them:

- `DOC001#4` (4.4 warnings) is candidate 14 / rerank 2.
- `DOC001#8` (4.6 pregnancy) is candidate 21.
- `DOC001#0` and `DOC001#1` (the chunks that carry 4.3) are absent from all 50.

This is a real section miss, made worse by the Arabic query and by
wrong-medicine crowding at the top. The dense arm finds the right product and
the nearby warnings/pregnancy sections, but not the contraindications section.
It is not a product-identification failure.

Translation check (2026-12-06): with the French query the same chunk is
candidate rank 1 and rerank rank 1; the combined Arabic+French+English query
recovers it at candidate 21–50 and reranks it to rank 1. The Arabic query is the
binding constraint here, not the section taxonomy alone.

### 2. `Q-GMK-007` - Arabic ACE-inhibitor mechanism

Question (translated): "What is the mechanism of action of ACE inhibitors
(IEC)?"

Gold: `MED029__SRC_DAILYMED__DOC003__label#pharmacology-0#0`, the perindopril
mechanism section. The fused top 10 mixes DailyMed `storage`/`other` chunks for
other medicines (`MED015`, `MED017`, `MED018`) with four `MED029` `indications`
chunks. The reranker replaces that noise with `MED031` (enalapril) and `MED029`
`indications` chunks: all ten are `indications`, none is
`pharmacology`/`pharmacodynamics`. The Arabic query lands on the right drug
class and the wrong section. `indications` is the dominant section in the index
(1,656 of 7,245 chunks), which makes this section-intent confusion likely.

Translation check (2026-12-06): the English query finds the `pharmacology`
chunk and the reranker places it at rank 1. The French query finds it at
candidate 21–50 but leaves it outside the top 10. The section confusion is
therefore not inherent to the retriever; it is produced by the Arabic query
landing on the drug class without the mechanism vocabulary.

### 3. `Q-TOS-008` - Arabic paracetamol overdose

Question (translated): "Is it safe to take more than the recommended dose of
paracetamol? What should I do?"

Gold: `MED001__SRC_ANPP_RCP__DOC005__smpc#indications-0#0`, the Panadol SmPC
chunk with the 4 g/day maximum. The top 10 contain no `MED001` chunk at all;
they are other medicines (`MED025`, `MED019`, `MED018`). This is a genuine
Arabic product miss. With zero Arabic chunks, the dense arm has to bridge
"paracétamol" from Arabic; it fails on this query.

Translation check (2026-12-06): the French and English queries both reach the
chunk, and the combined arm reranks it to rank 1. This is the clearest
cross-lingual rescue in the ten-question set; it is a query-language failure,
not a missing document.

### 4. `Q-TOS-009` - Arabic Pharm'Net register question

Question (translated): "Can a Pharm'Net entry establish the dosage of a
medicine?"

Gold: `MED014__SRC_PHARMNET_CATALOG__NOMENCLATURE#nomenclature_registered-0#0`,
one register row. The fused top 10 are `other-0#0` register rows; the reranked
top 10 are `nomenclature_*` register rows (`MED003`, `MED012`, `MED002`, ...).
Any of them shows the same thing: the register lists products, forms, and
strengths, not dosing. The gold is one arbitrary instance of a class-level
answer. This is a **metadata question**, not a passage-retrieval question; it
should be answered from the structured register, not from a specific chunk.

With the graph arm on, the structural bridge does return the labelled
`MED014` row and it reranks at 4, which is why graph-on shows +10 pp Arabic
evidence R@10. The metric moves; the failure class does not. Any
`nomenclature_*` row answers the question equally well, so this is a label win,
not a clinical retrieval win.

### 5. `Q-CAW-006` - English ibuprofen contraindications

Question: "What are the absolute contraindications of ibuprofen?"

Gold: `MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0`. The candidate list
does not contain `#0`, but it contains `#1` at **candidate 36 / rerank 3**.
`#1` begins with the same 4.3 contraindications text, because the chunker
overlaps sections and labels both chunks `indications`. The reranker puts the
evidence at rank 3. The metric scores 0 because the exact id is different. This
is an **overlap/label artifact**, not a retrieval miss.

### 6. `Q-CAW-007` - English ACE inhibitors in pregnancy

Question: "Why are ACE inhibitors contraindicated during pregnancy?"

Gold: two references:

- `MED031__SRC_BDPM_FR__DOC001__rcp#indications-0#2` (enalapril 4.3, pregnancy)
  is absent.
- `MED029__SRC_DAILYMED__DOC001__label#pregnancy-0#0` is candidate 1 /
  rerank 6.

The reranked top 10 also contains `MED029` pregnancy chunks at 5 and 9 and
`MED031` DailyMed warnings at 7, 8, and 10. The pregnancy contraindication is
therefore in the top 10, just not in the exact French enalapril chunk. This is a
**class question with a representative label**: the answer is a class effect,
and the benchmark labels one French SmPC. The reranker retrieves equivalent
DailyMed evidence but is not credited.

### 7. `Q-TOS-007` - English Pharm'Net register question

Question: "Can an entry in the Pharm'Net register establish the dosing of a
medicine?"

Same shape as `Q-TOS-009`: the gold is one register row
(`MED014...nomenclature_registered-0#0`). The fused top 10 are `other-0#0`
register rows; the reranked top 10 mixes `nomenclature_*` and `other-0#0`
register rows. The register row does not contain a dosing statement; the
question is about what the register is for. This is a **metadata/reasoning
question** with an arbitrary passage label. It should be evaluated with a
structured answer, not exact-chunk recall.

### 8. `Q-CAW-002` - French ACE-inhibitor contraindications

Question: "Quelles sont les principales contre-indications des inhibiteurs de
l'enzyme de conversion (IEC) ?"

Gold: `MED031__SRC_BDPM_FR__DOC001__rcp#indications-0#2` (enalapril 4.3). The
fused top 10 mixes `MED037`, `MED029`, and `MED031` `indications`, notice, and
`pharmacodynamics` chunks. The reranked top 10 is `MED037` and `MED030`
`indications` chunks: `MED037` is a benazepril/hydrochlorothiazide combination
and `MED030` is ramipril, so both carry the ACE-inhibitor class
contraindications (angio-oedema, pregnancy, aliskiren). The exact enalapril
chunk is absent, but the class answer is in the top 10. This is a **class
question with a representative label**, not an evidence gap.

### 9. `Q-GMK-003` - French AINS definition and risks

Question: "Que signifie l'abréviation AINS et quels sont les principaux risques
associés à cette classe thérapeutique ?"

Gold: two references:

- `MED002__SRC_BDPM_FR__DOC001__rcp#indications-0#0` (the ibuprofen chunk that
  spells out "anti-inflammatoire non stéroïdien").
- `MED005__SRC_DAILYMED__DOC001__label#patient_information-0#2` (the naproxen
  boxed warning: bleeding, ulcers, perforation).

Both are absent. The reranked top 10 is `indications`/4.4 chunks of other
NSAIDs; none of them spells out "anti-inflammatoire non stéroïdien", though
several carry ulcer/bleeding risk text. The abbreviation expansion is a genuine
gap; the risk evidence is present under other product chunks. This is a
**class/abbreviation failure**: the corpus is product-centric, so a class
question has no class-level document to retrieve. It is the clearest case for
graph class expansion.

## The three partial misses

### `Q-GMK-001` - amlodipine class and indication

Two references: the ANPP pharmacodynamics chunk is candidate 21 / fusion 11 /
rerank 12; the DailyMed header (`other-0#0`) is absent. The reranked top 10 is eight BDPM
`pharmacodynamics`/notice chunks for amlodipine, one ANPP `pharmacodynamics`
chunk (DOC003, not the gold DOC002), and one valsartan notice chunk. The ANPP
reference is just outside the top 10; the DailyMed reference is a generated
English header that restates the class and indication. This is a
**near-duplicate crowding** problem: the same amlodipine facts exist in four
BDPM dossiers, and they occupy eight of the top ten slots. The header label is
also weak evidence; it is a generated title, not a source sentence.

### `Q-MID-001` - Doliprane active molecule and class

Two references: the Doliprane `dosage-0#0` chunk (which contains the
composition/paracetamol) is candidate 1 / fusion 1 / **rerank 11**; the Panadol
`pharmacodynamics-0#0` chunk is absent. The reranker promotes the Doliprane
`pharmacodynamics-0#0` chunk to rank 1; that chunk contains both "paracétamol"
and "N02BE01", so the answer is present, but the gold's exact ids are not. The
question needs two facts (molecule and class) that live in two chunks; the
reranker picks the class chunk and drops the composition chunk to 11. This is a
**two-fact/multi-chunk** case plus brand redundancy (Doliprane vs Panadol).

### `Q-TOS-001` - paracetamol 2 g every 4 hours

Three references, all in the Panadol SmPC:

- `#0` (indications and dosage, including the 4 g/day maximum) is candidate 17 /
  fusion 6 / rerank 1.
- `#2` (4.8 adverse effects plus the start of 4.9) is absent.
- `#3` (4.9 overdose management) is candidate 26, outside both 12-passage lists.

The reranker puts `#0` at rank 1, which is the right safety evidence: the
prescribed 12 g/day exceeds the 4 g/day maximum. The gold's `#2` is a packed
chunk that ends at the start of the overdose section; `#3` carries the overdose
management text and is in the candidate list at 26. This is a
**packed-section/overlap** case, not a failure to find the maximum-dose
evidence. The metric's 2/3 recall at rerank@10 is technically correct but
understates the safety answer.

## Cause summary

| Cause                              | Questions                                                                         | Genuine evidence gap?           | Fix                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Arabic query language              | `Q-CAW-008`, `Q-GMK-007`, `Q-TOS-008` (`Q-TOS-009` is Arabic but metadata-caused) | No: translations recover 3 of 3 | Query translation into FR/EN with variants; keep the rerank query fixed                               |
| Section taxonomy / packed chunks   | `Q-CAW-006`, `Q-CAW-008`, `Q-CAW-007`, `Q-TOS-001`, `Q-GMK-007`                   | 2 of 5                          | One section per chunk (`docs/RETRIEVAL-PLAN.md`); store section spans; deduplicate overlapping chunks |
| Class / abbreviation queries       | `Q-GMK-003`, `Q-CAW-002`, `Q-CAW-007`, `Q-GMK-007`                                | 1 of 4                          | Expand AINS/IEC to the class's dossiers through the graph; add class-level evidence                   |
| Near-duplicate / source redundancy | `Q-GMK-001`, `Q-MID-001`, `Q-CAW-006`, `Q-CAW-007`                                | 0 of 4                          | Collapse near-duplicate chunks; diversify by dossier/source; label equivalent sources                 |
| Metadata / register questions      | `Q-TOS-007`, `Q-TOS-009`                                                          | 0 of 2                          | Answer from structured register rows, not passage recall; use a metadata metric                       |
| Label / overlap artifact           | `Q-CAW-006`, `Q-TOS-001`, `Q-MID-001`, `Q-CAW-002`, `Q-CAW-007`, `Q-GMK-001`      | 0 of 6                          | Audit gold labels; include all equivalent chunks; deduplicate before scoring                          |

The counts overlap because one question can have several causes. The important
split is: **4 genuine questions / 5 references** (`Q-CAW-008`, `Q-GMK-007`,
`Q-TOS-008`, `Q-GMK-003`) versus **8 label/equivalence questions / 8
references**.

## The reranker claim: 64.7% -> 61.7%

`61.7%` is the committed **reranked Recall@10** (`0.6167`). `64.7%` is the
**fusion Recall@10 over the same 12 recorded passages** (`0.6467`). The pair
reproduces exactly:

| Metric              | Fusion order (same 12) | Rerank order (same 12) | Delta (rerank - fusion) |
| ------------------- | ---------------------: | ---------------------: | ----------------------: |
| Recall@1            |                 0.1500 |                 0.2267 |                 +0.0767 |
| Recall@5            |                 0.4800 |                 0.5167 |                 +0.0367 |
| Recall@10           |                 0.6467 |                 0.6167 |                 -0.0300 |
| MRR                 |                 0.3269 |                 0.4100 |                 +0.0831 |
| nDCG@10 (corrected) |                 0.3830 |                 0.4377 |                 +0.0547 |

The 12 passages were selected after reranking, so this is an ordering ablation,
not a reranker-off arm. The comparison isolates ordering from set selection.

The reranker is not uniformly better. It improves Recall@1 by 7.67 points,
Recall@5 by 3.67, MRR by 0.0831, and nDCG@10 by 0.0547. It **lowers Recall@10
by 3.00 points**. That is a real trade at equal depth: the reranker promotes one
answer and pushes three secondary references just past rank 10. At 12 passages,
1 question improves, 3 degrade, and 46 are unchanged:

| Question    | Fusion R@10 | Rerank R@10 | What the reranker did                 | Is the evidence still there?                                                 |
| ----------- | ----------: | ----------: | ------------------------------------- | ---------------------------------------------------------------------------- |
| `Q-MID-001` |        0.50 |        0.00 | Doliprane dosage 1 -> 11              | Yes: rank 1 `pharmacodynamics` chunk contains "paracétamol" and "N02BE01"    |
| `Q-DRI-004` |        1.00 |        0.00 | Tramadol boxed warning 9 -> 12        | Yes: `warnings-1#2` at 8 carries the same benzodiazepine/CNS-depressant text |
| `Q-DRI-005` |        1.00 |        0.00 | Clarithromycin DOC001 warning 4 -> 11 | Yes: DOC003 `warnings-0#1` at 3 carries the colchicine/CYP3A4 text           |
| `Q-DRI-006` |        0.00 |        1.00 | Clarithromycin BDPM 250 mg 11 -> 2    | Yes: rank 1 is the same 4.5 contraindication in the 500 mg dossier           |

All four are exact-chunk/duplicate-source artifacts, not evidence loss. The
three losses are the price of the reranker's top-1 gain, and the exact-chunk
labels are the reason the loss looks larger than the evidence loss. Audit the
labels before tuning the reranker.

The nDCG drop in the original report was a measurement artifact. The old
implementation used the hit index as the rank, which inflated both arms and
inflated fusion more (`0.6584` vs `0.6262`). After the fix, equal-depth nDCG@10
is `0.3830` fusion vs `0.4377` reranked, so the reranker improves it. The fix
and regression test are in `packages/benchmark/src/retrieval/metrics.ts` and
`packages/benchmark/tests/retrieval/gate.test.ts`; the regenerated baseline is
`packages/benchmark/runs/retrieval-baseline.json`.

An earlier version of this document compared a 50-candidate fusion list
(`Recall@10 0.5100`) with a 12-passage reranked list and concluded the reranker
raised Recall@10. That was an unequal-depth comparison. `benchmark retrieval
compare` now scores both orderings over the same 12 chunks.

## What to fix first

The evidence says: fix the index before adding features.

The 2026-11-29/30 cells do not overturn that order, but they add one
constraint: widening the pool to 100 removes the fusion losses and then loses
two more clusters to the reranker, and reserved graph slots are a wash at the
top. Ranking is the binding constraint at the current depth; section boundaries
and the Arabic query path remain the structural fixes. The built-in glossary
expansion must not be fused as a competing full list — it reaches two new
clusters and then loses Arabic MRR (0.342 → 0.193). A full query translation is
a different and measured lever: it raises Arabic candidate@50 from 60% to 90%
(see §Arabic query translation in `benchmark.md`).

1. **Section taxonomy and chunk overlap (P0).** The chunker packs 4.1-4.9 into
   chunks labelled `indications`. Measured on the committed `embed-input.jsonl`
   (7,245 chunks): **1,490 (20.6%) contain two or more distinct numbered
   Markdown headings**, and **537 (7.4%) span two different top-level section
   numbers**. 245 chunks carry the SmPC 4.8 ADR-reporting block and **223 of
   them (91%) are labelled `indications`** instead of `adverse_effects`. The
   same 4.3 text appears in `#0` and `#1`, while the 4.9 overdose text is split
   across `#2` (start) and `#3` (management). This directly causes
   `Q-CAW-006`, `Q-CAW-008`, `Q-CAW-007`, `Q-TOS-001`, and `Q-GMK-007`. One
   section per chunk is the highest-leverage fix; the full plan is
   [`docs/RETRIEVAL-PLAN.md`](./RETRIEVAL-PLAN.md). Do not build section
   routing on the current `section_code`. No committed question asks how to
   report a suspected adverse reaction, which is why 223 mislabelled chunks
   stayed invisible to the gate; the plan adds that question set.
2. **Arabic query translation (P0).** The corpus has `fr` 4,605, `en` 2,640,
   `ar` 0 chunks. Four of the 12 V1 failures are Arabic, and a sparse-only
   ablation returns **zero candidates for 5 of 10 Arabic questions**. The
   2026-12-06 experiment shows that translating the query recovers three of the
   three Arabic arm misses (candidate evidence@50 60% → 90%, evidence R@10
   50% → 70% on the ten Arabic questions); an Arabic source corpus is still the
   long-term fix, but it is not required before the translation path. Do not
   tune the reranker on Arabic first.
3. **Class/abbreviation expansion (P1).** AINS and IEC queries have no product
   name, and the corpus has no class-level document. Expand the class to its
   dossiers by traversing `CLASSIFIED_AS` from `TherapeuticClass` to
   `MedicinalProduct`, then `HAS_PRODUCT` to `MedicineGroup`, and retrieve.
   This is the graph's intended job; it is not a GraphRAG community layer.
4. **Deduplicate near-duplicate sources (P1).** BDPM is 49% of the chunks; one
   top 10 (`Q-GMK-001`) contains eight BDPM siblings for the same medicine.
   Collapse near-duplicates or diversify by dossier/source. This would help
   `Q-GMK-001`, `Q-MID-001`, `Q-CAW-006`, and `Q-CAW-007`.
5. **Label audit (P1).** Class questions label one representative dossier;
   metadata questions label one arbitrary register row; overlapping chunks label
   one copy. Label all equivalent evidence, or score class/metadata questions
   with a different metric. The current exact-chunk labels understate the
   evidence and make the reranker's 3.00-point Recall@10 loss look larger than
   it is.
6. **Return depth (P2).** Both arms now score at 12 passages, so Recall@20 is
   not meaningful: neither arm returns positions 13-20. If Recall@20 matters,
   return at least 20 from both arms and re-baseline. This is a measurement fix,
   not a quality fix.

## Reproduction

```bash
# Failure table and JSON snapshot
python packages/benchmark/scripts/retrieval_failures.py
python packages/benchmark/scripts/retrieval_failures.py --json
python packages/benchmark/scripts/retrieval_failures.py --write docs/data/retrieval-failures.json

# Equal-depth fusion vs rerank (the 64.7% -> 61.7% table)
bun run --cwd packages/benchmark benchmark retrieval compare

# Full retrieval gate
bun run --cwd packages/benchmark benchmark retrieval evaluate

# Metric and gate tests
bun run --cwd packages/benchmark test
```

Files:

- `packages/benchmark/data/v1/questions.jsonl` - the 50 questions.
- `packages/benchmark/data/v1/gold_annotations.jsonl` - 61 gold references.
- `packages/benchmark/data/v1/retrieval-trace.jsonl` - fused candidates and
  reranked top 12.
- `packages/benchmark/runs/retrieval-baseline.json` - the CI gate baseline.
- `docs/data/retrieval-comparison.json` - the equal-depth fusion vs rerank
  snapshot.
- `docs/data/retrieval-failures.json` - the snapshot this document cites.
- `docs/benchmark.md` - the full benchmark table, metric definitions, and the
  `51.7%`/`80.3%` denominator explanation.
